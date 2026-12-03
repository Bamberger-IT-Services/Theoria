// Verteilung: Export, Einstellungen und der Upload als Hintergrundauftrag.
// DATA_DIR/uploads.json hält die Aufträge mit Protokoll und je Rundgang das Manifest: Ort
// (Art, Host, Port, Zielordner), Unterordner und die übertragenen Dateien.
// Leitsatz: Am Ziel wird nur gelöscht oder überschrieben, was nachweislich dieser Dienst
// dorthin gelegt hat, an genau diesem Ort. Passt der Ort nicht, wird dort nichts gelöscht;
// einen vorhandenen Ordner ohne Manifest übernimmt nur eine ausdrückliche Bestätigung.
// Aufträge laufen nacheinander. Ein Neustart setzt sie nicht fort: Beim Start erscheint
// jeder offene Lauf als abgebrochen. Das Manifest steht vor der ersten Datei auf der Platte
// (Dateien ohne bestätigten Abschluss mit Prüfsumme null), Löschen geht also auch danach.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { exportName, packageEntries, writeSingleHtml, writeZip } from "./export.mjs";
import { slugOf } from "./public/project-state.js";
import { writeAtomic } from "./storage.mjs";
import { scrub } from "./targets.mjs";
import { connectTarget } from "./transfer.mjs";

const FILE = "uploads.json";
const KEEP_JOBS = 30;
const MAX_LOG = 300;
const SAVE_EVERY_MS = 1000;
const ABORTED = "Der Dienst wurde neu gestartet. Dieser Lauf wurde abgebrochen und nicht fortgesetzt.";
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const typeOf = (file) => CONTENT_TYPES[path.extname(file)] || "application/octet-stream";
const conflict = (message) => Object.assign(Error(message), { status: 409 });
class Stopped extends Error {}

/** Ort auf dem Ziel. Ändert sich einer der Werte, ist es ein anderer Ort, auch bei gleicher Ziel-ID. */
const placeOf = (t) => ({ type: t.type, host: t.host, port: t.port ?? null, dir: t.dir });
const samePlace = (a, b) => !!a && !!b && ["type", "host", "port", "dir"].every((key) => a[key] === b[key]);

export async function createDistribution({
  data,
  root,
  images,
  state,
  commit,
  settings,
  publicBase = () => null,
  embedOrigins = () => [],
  connect = connectTarget,
  fetcher,
  log = () => {},
}) {
  const file = path.join(data, FILE);
  let stored = { jobs: [], manifests: {} };
  try {
    stored = { ...stored, ...JSON.parse(await readFile(file, "utf8")) };
  } catch (e) {
    if (e.code !== "ENOENT") throw Error("uploads.json ist nicht lesbar (" + e.message + ")");
  }
  const { jobs, manifests } = stored;
  // Nur im Speicher, nie am Auftrag: Aufträge landen in uploads.json und im Browser.
  const secrets = new WeakMap();
  let queue = Promise.resolve(),
    savedAt = 0;
  function persist() {
    savedAt = Date.now();
    const text = JSON.stringify({ jobs: jobs.slice(-KEEP_JOBS), manifests });
    queue = queue.catch(() => {}).then(() => writeAtomic(file, text));
    return queue;
  }
  /** Während der Übertragung genügt ein Stand je Sekunde; fehlt er, wird eine Datei erneut übertragen. */
  const persistSometimes = () => (Date.now() - savedAt >= SAVE_EVERY_MS ? persist() : undefined);
  const write = (job, text) => {
    job.log.push({ at: new Date().toISOString(), text });
    if (job.log.length > MAX_LOG) job.log.splice(1, job.log.length - MAX_LOG);
  };
  async function recordResult(job, result) {
    const project = state[job.project];
    if (!project) return;
    await commit(job.project, {
      ...project,
      distribution: { ...project.distribution, lastUpload: { at: new Date().toISOString(), kind: job.kind, ...result } },
    });
  }

  // Beim Start: Was nicht fertig wurde, bleibt sichtbar stehen.
  const interrupted = jobs.filter((j) => j.status === "queued" || j.status === "running");
  for (const job of interrupted) {
    job.status = "aborted";
    job.finishedAt = new Date().toISOString();
    write(job, ABORTED);
    log("upload_aborted", { project: job.project, job: job.id });
    await recordResult(job, { status: "aborted", files: job.done || 0 });
  }
  if (interrupted.length) await persist();

  const slugFor = (project) => project.distribution?.slug || slugOf(project.title);
  /** Rundgang, dessen Dateien an diesem Ort in diesem Ordner liegen; das eigene Manifest zählt nicht. */
  function holder(projectId, place, slug) {
    for (const [id, m] of Object.entries(manifests))
      if (id !== projectId && samePlace(m.place, place) && [m, ...(m.leftovers || [])].some((x) => x.slug === slug)) return id;
    return null;
  }
  /** Was gegen einen Upload spricht. Wirft mit einer Meldung für die Oberfläche. */
  function checkUpload(project) {
    if (!project.published || project.deletedAt) throw conflict("Bitte zuerst veröffentlichen.");
    const targetId = project.distribution?.targetId;
    if (!targetId) throw conflict("Für diesen Rundgang ist kein Ziel gewählt.");
    const target = settings.target(targetId);
    if (!target) throw conflict("Das gewählte Ziel gibt es nicht mehr.");
    if (!target.lastCheck?.ok) throw conflict("Das Ziel ist nicht geprüft. Bitte zuerst die Verbindung testen.");
    const slug = slugFor(project);
    for (const other of Object.values(state))
      if (other.id !== project.id && other.distribution?.targetId === targetId && slugFor(other) === slug && !other.deletedAt)
        throw conflict(`Der Unterordner „${slug}“ gehört auf diesem Ziel schon zu „${other.title}“.`);
    const held = holder(project.id, placeOf(target), slug);
    if (held) throw conflict(`Im Unterordner „${slug}“ liegen noch die Dateien von „${state[held]?.title || "einem anderen Rundgang"}“.`);
    return { target, slug };
  }
  function checkpoint(job) {
    if (job.stop) throw new Stopped(job.stop);
  }

  /** Löscht genau die aufgeführten Dateien, dann die leeren Ordner; nie rekursiv. */
  async function removeFiles(connection, slug, files, job) {
    const paths = Object.keys(files);
    const dirs = new Set(paths.map((p) => path.posix.dirname(p)).filter((d) => d !== "."));
    for (const file of paths) {
      checkpoint(job);
      await connection.del(`${slug}/${file}`);
      delete files[file];
      job.done++;
      write(job, file + " gelöscht");
      await persistSometimes();
    }
    for (const dir of dirs) await connection.rmdir(`${slug}/${dir}`);
    await connection.rmdir(slug);
  }
  /** Reste aus einem früheren Unterordner am selben Ort. */
  async function clearLeftovers(connection, manifest, job) {
    for (const left of [...(manifest.leftovers || [])]) {
      if (holder(job.project, manifest.place, left.slug))
        write(job, `Im alten Ordner „${left.slug}“ liegt inzwischen ein anderer Rundgang. Dort wird nichts gelöscht.`);
      else await removeFiles(connection, left.slug, left.files, job);
      manifest.leftovers = manifest.leftovers.filter((x) => x !== left);
    }
    if (!manifest.leftovers?.length) delete manifest.leftovers;
  }

  async function runUpload(job) {
    const project = state[job.project];
    const { target, slug } = checkUpload(project);
    const secret = await settings.secretOf(target);
    secrets.set(job, secret);
    write(job, `Verbinde mit ${target.name} …`);
    await persist();
    const connection = await connect(target, secret, { fetcher });
    try {
      const entries = await packageEntries(project, {
        root,
        images,
        publicBase: publicBase(),
        embedOrigins: embedOrigins(),
      });
      const place = placeOf(target);
      const previous = manifests[job.project];
      const atPlace = samePlace(previous?.place, place);
      const sameFolder = atPlace && previous.slug === slug;
      if (previous && !atPlace)
        write(job, "Das Ziel zeigt jetzt auf einen anderen Ort. Am alten Ort wird nichts gelöscht, dort bleibt die Kopie liegen.");
      if (!sameFolder && !job.adopt && (await connection.exists(slug))) {
        job.blocked = "folder-exists";
        throw Error(`Den Ordner „${slug}“ gibt es am Ziel schon, und er stammt nicht aus diesem Rundgang. Es wurde nichts geändert. Anderen Unterordner wählen oder das Überschreiben bestätigen.`);
      }
      const known = sameFolder && !job.force ? previous.files : {};
      const changed = entries.filter((e) => known[e.path] !== e.hash);
      const wanted = new Set(entries.map((e) => e.path));
      const orphans = sameFolder ? Object.keys(previous.files).filter((p) => !wanted.has(p)) : [];
      job.total = changed.length + orphans.length;
      job.done = 0;
      write(job, `${changed.length} von ${entries.length} Dateien sind geändert, ${orphans.length} werden entfernt.`);
      const leftovers = atPlace ? [...(previous.leftovers || []), ...(sameFolder ? [] : [{ slug: previous.slug, files: previous.files }])] : [];
      const current = { targetId: target.id, place, slug, files: sameFolder ? { ...previous.files } : {} };
      if (leftovers.length) current.leftovers = leftovers;
      // Vor der ersten Datei auf die Platte: Auch ein Abbruch hinterlässt nichts Unbekanntes.
      for (const entry of changed) current.files[entry.path] = null;
      manifests[job.project] = current;
      await persist();
      await connection.mkdirp("");
      await connection.mkdirp(slug);
      for (const dir of new Set(changed.map((e) => path.posix.dirname(e.path)).filter((d) => d !== ".")))
        await connection.mkdirp(`${slug}/${dir}`);
      for (const entry of changed) {
        checkpoint(job);
        await connection.put(`${slug}/${entry.path}`, entry.data ?? (await readFile(entry.file)), typeOf(entry.path));
        current.files[entry.path] = entry.hash;
        job.done++;
        write(job, entry.path + " übertragen");
        await persistSometimes();
      }
      for (const orphan of orphans) {
        checkpoint(job);
        await connection.del(`${slug}/${orphan}`);
        delete current.files[orphan];
        job.done++;
        write(job, orphan + " entfernt");
        await persistSometimes();
      }
      await clearLeftovers(connection, current, job);
      const url = `${target.publicUrl}/${slug}/`;
      write(job, "Fertig: " + url);
      await recordResult(job, { status: "done", files: entries.length, transferred: changed.length, url, targetId: target.id });
      log("upload_finished", { project: job.project, target: target.id, files: changed.length });
    } finally {
      await connection.close().catch(() => {});
    }
  }
  async function runRemove(job) {
    const manifest = manifests[job.project];
    if (!manifest) return write(job, "Auf dem Ziel liegt nichts von diesem Rundgang.");
    const target = settings.target(manifest.targetId);
    if (!target) throw Error("Das Ziel gibt es nicht mehr. Die Dateien bleiben dort liegen.");
    if (!samePlace(manifest.place, placeOf(target)))
      throw Error("Das Ziel zeigt inzwischen auf einen anderen Ort. Dort wird nichts gelöscht, die Kopie am alten Ort bleibt liegen.");
    const secret = await settings.secretOf(target);
    secrets.set(job, secret);
    write(job, `Verbinde mit ${target.name} …`);
    await persist();
    const connection = await connect(target, secret, { fetcher });
    try {
      job.total = Object.keys(manifest.files).length;
      job.done = 0;
      const owner = holder(job.project, manifest.place, manifest.slug);
      if (owner) write(job, `Im Ordner „${manifest.slug}“ liegt ein anderer Rundgang. Dort wird nichts gelöscht.`);
      else await removeFiles(connection, manifest.slug, manifest.files, job);
      await clearLeftovers(connection, manifest, job);
      delete manifests[job.project];
      await recordResult(job, { status: "removed", files: 0 });
      write(job, "Vom Webserver gelöscht.");
      log("upload_removed", { project: job.project, target: target.id });
    } finally {
      await connection.close().catch(() => {});
    }
  }

  let running = false,
    idle = Promise.resolve();
  async function pump() {
    if (running) return;
    running = true;
    for (let job; (job = jobs.find((j) => j.status === "queued")); ) {
      job.status = "running";
      job.startedAt = new Date().toISOString();
      try {
        await (job.kind === "remove" ? runRemove(job) : runUpload(job));
        job.status = "done";
      } catch (e) {
        if (e instanceof Stopped) {
          job.status = "aborted";
          write(job, "Abgebrochen: " + e.message);
          await recordResult(job, { status: "aborted", files: job.done || 0 }).catch(() => {});
        } else {
          job.status = "error";
          // Fehler von Gegenstellen sind Fremdtext: Geheimnisse dürfen darin nicht stehen.
          const message = scrub(e.syscall ? "Lokaler Dateifehler (" + e.code + ")." : e.message, secrets.get(job));
          job.error = message;
          write(job, "Abbruch: " + message);
          log("upload_failed", { project: job.project, job: job.id, kind: job.kind });
          await recordResult(job, { status: "error", files: job.done || 0, message }).catch(() => {});
        }
      }
      job.finishedAt = new Date().toISOString();
      if (jobs.length > KEEP_JOBS * 2) jobs.splice(0, jobs.length - KEEP_JOBS);
      await persist().catch((e) => log("error", { code: e.code, path: FILE }));
    }
    running = false;
  }
  /** Stoppt wartende und laufende Aufträge; ein laufender endet nach der aktuellen Datei. */
  function stopJobs(projectId, reason, kinds = ["upload", "remove"]) {
    let active = false;
    for (const job of jobs) {
      if (job.project !== projectId || !kinds.includes(job.kind)) continue;
      if (job.status === "queued") {
        job.status = "aborted";
        job.finishedAt = new Date().toISOString();
        write(job, "Abgebrochen: " + reason);
      } else if (job.status === "running") {
        job.stop = reason;
        active = true;
      }
    }
    return active;
  }
  function enqueue(projectId, kind, { force = false, adopt = false } = {}) {
    // Ein Rückzug überholt wartende Uploads, doppelte Wartende braucht niemand.
    for (const job of jobs)
      if (job.project === projectId && job.status === "queued") {
        if (job.kind === kind) return job;
        job.status = "aborted";
        job.finishedAt = new Date().toISOString();
        write(job, "Durch einen neueren Auftrag ersetzt.");
      }
    const job = {
      id: crypto.randomUUID(),
      project: projectId,
      kind,
      force: !!force,
      adopt: !!adopt,
      status: "queued",
      createdAt: new Date().toISOString(),
      total: 0,
      done: 0,
      log: [],
    };
    jobs.push(job);
    write(job, kind === "remove" ? "Löschen vom Webserver eingeplant." : "Upload eingeplant.");
    idle = persist().then(pump, pump).catch((e) => log("error", { code: e.code, path: FILE }));
    return job;
  }
  const latest = (projectId) => jobs.filter((j) => j.project === projectId).at(-1);
  /** Liegt am Ziel noch etwas von diesem Rundgang? */
  function copyOf(projectId) {
    const m = manifests[projectId];
    if (!m) return null;
    const target = settings.target(m.targetId);
    return { url: target ? `${target.publicUrl}/${m.slug}/` : null, files: Object.keys(m.files).length, reachable: samePlace(m.place, target && placeOf(target)) };
  }

  const sink = (res, headers) => {
    let started = false;
    return (chunk) =>
      new Promise((resolve, reject) => {
        if (!started) {
          started = true;
          res.writeHead(200, headers);
        }
        res.write(chunk, (e) => (e ? reject(e) : resolve()));
      });
  };

  return {
    copyOf,
    /** Nach dem Veröffentlichen: nur mit Ziel und, ohne ausdrückliche Wahl, wenn automatisch eingestellt. */
    afterPublish(id, wanted) {
      const d = state[id].distribution;
      if (!d?.targetId || !(wanted ?? d.autoUpdate !== false)) return null;
      return enqueue(id, "upload");
    },
    /**
     * Nach Zurücknehmen oder Papierkorb. Ein laufender Upload endet immer: Der Stand ist nicht
     * mehr öffentlich. Gelöscht wird am Ziel nur auf ausdrückliche Wahl im Dialog (wanted === true).
     */
    afterUnpublish(id, wanted) {
      const active = stopJobs(id, "Der Rundgang wurde zurückgenommen.", ["upload"]);
      if (wanted !== true || (!manifests[id] && !active)) return null;
      return enqueue(id, "remove");
    },
    /** Exportierte Pakete dürfen Anfragen senden, wenn ihre Domain eingetragen ist. */
    corsOrigin(req, publicId) {
      const origin = req.headers.origin;
      if (!origin) return null;
      const project = Object.values(state).find((p) => p.publicId === publicId);
      if (!project?.published?.settings?.enquiriesEnabled || project.deletedAt || project.export?.enquiry !== "service") return null;
      return [...embedOrigins(), ...settings.origins()].includes(origin) ? origin : null;
    },
    /** Läuft nur hinter Anmeldung und CSRF-Prüfung in server.mjs. Löschen geht auch im Papierkorb. */
    async projectRoute(req, res, url, id, parts, { send, readBody, ip }) {
      if (parts[3] === "upload" && req.method === "POST" && parts[4] === "cancel" && !parts[5]) {
        stopJobs(id, "Auf Wunsch gestoppt.");
        send(res, 200, { job: latest(id) ?? null });
        return true;
      }
      if (parts[3] === "upload" && req.method === "POST" && parts[4] === "remove" && !parts[5]) {
        if (!manifests[id]) throw conflict("Auf dem Ziel liegt nichts von diesem Rundgang.");
        send(res, 202, { job: enqueue(id, "remove") });
        return true;
      }
      if (parts[3] === "upload" && !parts[4] && req.method === "GET") {
        send(res, 200, { job: latest(id) ?? null, lastUpload: state[id].distribution?.lastUpload, copy: copyOf(id) });
        return true;
      }
      if (state[id].deletedAt) return false;
      if (parts[3] === "export" && req.method === "GET") {
        const project = state[id];
        const type = url.searchParams.get("type") || "zip";
        if (!["zip", "html"].includes(type)) throw Error("Unbekannte Exportart.");
        if (!project.published) throw conflict("Bitte zuerst veröffentlichen.");
        const context = { root, images, publicBase: publicBase(), embedOrigins: embedOrigins() };
        const name = exportName(project);
        const headers = (mime, ext) => ({
          "Content-Type": mime,
          "Content-Disposition": `attachment; filename="${name}.${ext}"`,
          "Cache-Control": "no-store",
        });
        if (type === "zip") {
          const entries = await packageEntries(project, context);
          await writeZip(entries, name, sink(res, headers("application/zip", "zip")), new Date(project.published.publishedAt || Date.now()));
        } else await writeSingleHtml(project, context, sink(res, headers("text/html; charset=utf-8", "html")));
        res.end();
        log("tour_exported", { project: id, type, ip });
        return true;
      }
      if (parts[3] === "upload" && !parts[4] && req.method === "POST") {
        const options = await readBody(req);
        checkUpload(state[id]);
        send(res, 202, { job: enqueue(id, "upload", { force: options.force === true, adopt: options.adopt === true }) });
        return true;
      }
      return false;
    },
    async settingsRoute(req, res, url, parts, { send, readBody, info }) {
      const allowed = (methods) => {
        if (methods.includes(req.method)) return true;
        send(res, 405, { error: "Methode nicht erlaubt." });
        return false;
      };
      if (url.pathname === "/api/distribution") {
        if (allowed(["GET", "HEAD"])) send(res, 200, info(req));
        return true;
      }
      if (url.pathname === "/api/settings/embed") {
        if (allowed(["PUT"])) {
          const b = await readBody(req);
          send(res, 200, { allowedOrigins: await settings.setEmbedOrigins(b.allowedOrigins) });
        }
        return true;
      }
      if (url.pathname === "/api/ssh-public-key") {
        if (allowed(["GET", "HEAD"])) send(res, 200, { publicKey: await settings.publicKey() });
        return true;
      }
      if (parts[1] !== "targets") return false;
      const id = parts[2];
      if (!id) {
        if (req.method === "GET") send(res, 200, settings.list());
        else if (allowed(["POST"])) send(res, 201, await settings.save(null, await readBody(req)));
        return true;
      }
      if (parts[3] === "test" && !parts[4]) {
        if (allowed(["POST"])) send(res, 200, await settings.test(id, { connect, fetcher }));
        return true;
      }
      if (parts[3] === "trust" && !parts[4]) {
        if (allowed(["POST"])) send(res, 200, await settings.trust(id, await readBody(req)));
        return true;
      }
      if (parts[3]) return false;
      if (req.method === "DELETE") {
        await settings.remove(id);
        send(res, 200, { ok: true });
      } else if (allowed(["POST"])) send(res, 200, await settings.save(id, await readBody(req)));
      return true;
    },
    settled: () => idle,
  };
}
