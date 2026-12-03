// Review-Funde zu PR #22. Leitsatz: Am Ziel wird nur gelöscht oder überschrieben, was
// nachweislich dieser Dienst dorthin gelegt hat, an genau diesem Ort.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDistribution } from "../distribution.mjs";
import { forbiddenHost, guardedFetch, linkLocal, resolveChecked } from "../netguard.mjs";
import { generateSecretKey, parseSecretKey } from "../secrets.mjs";
import { cleanTarget, createSettings } from "../targets.mjs";
import { connectTarget } from "../transfer.mjs";
import { login, startServer } from "./helpers.mjs";
import { davSim, ftpsSim, s3Sim, sftpSim, testCertificate } from "./simulatoren.mjs";

const SECRET = "review-geheimnis-Qw3!";
const root = fileURLToPath(new URL("..", import.meta.url));
const temp = () => mkdtemp(path.join(os.tmpdir(), "helios-review-"));
const until = async (check, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) {
    const value = await check();
    if (value) return value;
  }
  throw Error("Zeitlimit im Test");
};
const finished = (job) => until(() => ["done", "error", "aborted"].includes(job.status));
const hash = "a".repeat(64);

/** Dienstschicht mit Ziel im Speicher: je Ort (Host und Ordner) eine Menge von Dateien. */
async function world({ gate, failDelete, dir } = {}) {
  const data = dir || (await temp());
  await writeFile(path.join(data, hash + ".jpg"), "x");
  const places = {};
  const state = {};
  const target = { id: "t1", name: "T", type: "SFTP", host: "alt", port: 22, dir: "/a", publicUrl: "https://x.test", lastCheck: { ok: true } };
  const settings = { target: (id) => (id === target.id ? target : null), secretOf: async () => "mock-geheimnis", origins: () => [] };
  const connect = async (t) => {
    const key = t.host + ":" + t.dir;
    const fs = (places[key] ??= new Set());
    return {
      exists: async (rel) => [...fs].some((f) => f.startsWith(rel + "/")),
      mkdirp: async () => {},
      put: async (rel) => {
        await gate?.(rel);
        fs.add(rel);
      },
      del: async (rel) => {
        if (failDelete?.(rel)) throw Error("Löschen fehlgeschlagen");
        fs.delete(rel);
      },
      rmdir: async () => {},
      close: async () => {},
    };
  };
  const images = { fileOf: (r) => path.join(data, path.basename(r)) };
  const dist = await createDistribution({ data, root, images, state, commit: async (id, next) => void (state[id] = next), settings, connect });
  const tour = (id, slug) => {
    state[id] = {
      id,
      publicId: "p" + id,
      title: "Rundgang " + id,
      distribution: { targetId: "t1", slug },
      scenes: [],
      published: { title: id, publishedAt: "2026-11-06", settings: {}, floors: [], scenes: [{ id: "s", name: "a", image: `/bilder/${hash}.jpg`, yaw: 0, pitch: 0, hotspots: [] }] },
    };
  };
  return { dist, state, target, places, tour, data };
}

test("Fund 1: Umzug des Ziels: kein „0 geändert“, kein Löschen am neuen Ort", async () => {
  const { dist, target, places, tour } = await world();
  tour("A", "haus");
  let job = dist.afterPublish("A", true);
  await finished(job);
  assert.equal(job.status, "done", job.error);
  const count = places["alt:/a"].size;
  target.host = "neu";
  target.dir = "/leer";
  job = dist.afterPublish("A", true);
  await finished(job);
  assert.equal(job.status, "done", job.error);
  assert.equal(places["neu:/leer"].size, count, "Am neuen Ort wird alles übertragen");
  assert.equal(places["alt:/a"].size, count, "Am alten Ort wird nichts gelöscht");
  assert.ok(job.log.some((l) => /alten Ort wird nichts gelöscht/.test(l.text)));

  // Das Ziel zieht erneut um: Das Manifest gehört nicht zum neuen Ort, also nichts löschen.
  target.dir = "/fremd";
  places["neu:/fremd"] = new Set(["haus/index.html", "haus/tour.json", "haus/fremd.html"]);
  job = dist.afterUnpublish("A", true);
  await finished(job);
  assert.equal(job.status, "error");
  assert.match(job.error, /anderen Ort/);
  assert.equal(places["neu:/fremd"].size, 3);
});

test("Fund 1: Auch ein anderer Port ist ein anderer Ort", async () => {
  const { dist, target, places, tour } = await world();
  tour("A", "haus");
  const job = dist.afterPublish("A", true);
  await finished(job);
  target.port = 2222;
  const removal = dist.afterUnpublish("A", true);
  await finished(removal);
  assert.equal(removal.status, "error");
  assert.ok(places["alt:/a"].size > 0);
});

test("Fund 2: Belegter Unterordner: B stoppt, Dateien von A und B bleiben", async () => {
  const { dist, state, places, tour } = await world();
  tour("A", "haus");
  let job = dist.afterPublish("A", true);
  await finished(job);
  state.A.distribution = { ...state.A.distribution, slug: "haus-2" };
  tour("B", "haus");
  job = dist.afterPublish("B", true);
  await finished(job);
  assert.equal(job.status, "error");
  assert.match(job.error, /noch die Dateien von „Rundgang A“/);
  // A zieht um und räumt den alten Ordner, danach ist er frei.
  job = dist.afterPublish("A", true);
  await finished(job);
  assert.equal(job.status, "done", job.error);
  assert.ok(![...places["alt:/a"]].some((f) => f.startsWith("haus/")));
  job = dist.afterPublish("B", true);
  await finished(job);
  assert.equal(job.status, "done", job.error);
  assert.ok(places["alt:/a"].has("haus/index.html") && places["alt:/a"].has("haus-2/index.html"));
});

test("Fund 2: Vor dem Löschen wird Fremdbelegung ausgeschlossen", async () => {
  const dir = await temp();
  const first = await world({ dir });
  first.tour("A", "haus");
  first.tour("B", "villa");
  await finished(first.dist.afterPublish("A", true));
  await finished(first.dist.afterPublish("B", true));
  // Zustand wie nach einem Fehler von außen: Zwei Manifeste nennen denselben Ordner.
  await first.dist.settled();
  await new Promise((r) => setTimeout(r, 30));
  const file = path.join(dir, "uploads.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  stored.manifests.B.slug = "haus";
  await writeFile(file, JSON.stringify(stored));
  const second = await world({ dir });
  second.tour("A", "haus");
  second.places["alt:/a"] = new Set(["haus/index.html"]);
  const job = second.dist.afterUnpublish("A", true);
  await finished(job);
  assert.ok(second.places["alt:/a"].has("haus/index.html"), "Datei im gemeinsam genannten Ordner bleibt");
  assert.ok(job.log.some((l) => /anderer Rundgang/.test(l.text)));
});

test("Fund 3: Vorhandener Ordner ohne Manifest wird nicht still übernommen", async () => {
  const { dist, places, tour } = await world();
  places["alt:/a"] = new Set(["kontakt/index.html", "kontakt/eigene.html"]);
  tour("A", "kontakt");
  let job = dist.afterPublish("A", true);
  await finished(job);
  assert.equal(job.status, "error");
  assert.equal(job.blocked, "folder-exists");
  assert.match(job.error, /gibt es am Ziel schon/);
  assert.equal(places["alt:/a"].size, 2, "Nichts wurde angefasst");
  assert.equal(dist.copyOf("A"), null);
});

test("Fund 3: S3, WebDAV und SFTP erkennen (FTPS: Fund 7) einen vorhandenen Ordner", async (t) => {
  const s3 = await s3Sim({ secretKey: SECRET });
  const dav = await davSim({ password: SECRET });
  try {
    const bucket = { type: "S3", host: s3.url, dir: "bucket/touren", user: "SIMKEY", region: "eu-sim" };
    const a = await connectTarget(bucket, SECRET);
    assert.equal(await a.exists("kontakt"), false);
    s3.files.set("bucket/touren/kontakt/seite.html", { data: Buffer.from("x") });
    assert.equal(await a.exists("kontakt"), true);
    assert.equal(await a.exists("kon"), false, "Nur ganze Ordner zählen");
    // Schlüssel ohne Listenrecht: Im Zweifel gilt der Ordner als belegt.
    s3.seen.denyList = true;
    assert.equal(await a.exists("leer"), true);
    const b = await connectTarget({ type: "WebDAV", host: dav.url + "/dav", user: "dav" }, SECRET);
    assert.equal(await b.exists("kontakt"), false);
    await b.mkdirp("kontakt");
    assert.equal(await b.exists("kontakt"), true);
  } finally {
    await s3.close();
    await dav.close();
  }
  const sim = await sftpSim({ user: "u", password: SECRET });
  if (!sim) return t.skip("ssh2 ist nicht installiert");
  try {
    const target = { type: "SFTP", host: "127.0.0.1", port: sim.port, user: "u", dir: "/web", auth: "password" };
    const { fingerprint } = await connectTarget(target, SECRET).catch((e) => e);
    const c = await connectTarget({ ...target, hostKeyFingerprint: fingerprint }, SECRET);
    await c.mkdirp("");
    assert.equal(await c.exists("kontakt"), false);
    await c.mkdirp("kontakt");
    assert.equal(await c.exists("kontakt"), true);
    await c.close();
  } finally {
    await sim.close();
  }
});

test("Fund 3: Bestätigung übernimmt den Ordner, Fremdes bleibt beim Löschen stehen", async () => {
  const dir = await temp();
  const server = await startServer({ DATA_DIR: dir, PUBLIC_PORT: "0", ADMIN_PORT: "0" });
  const admin = server.base("admin");
  const { headers } = await login(admin);
  const sim = await s3Sim({ secretKey: SECRET });
  const ok = async (route, method = "GET", value) => {
    const r = await fetch(admin + "/api/" + route, { method, headers, body: value === undefined ? undefined : JSON.stringify(value) });
    const body = await r.json();
    assert.ok(r.ok, route + ": " + body.error);
    return body;
  };
  try {
    const p = await ok("projects", "POST", {});
    const img = await fetch(`${admin}/api/projects/${p.id}/images`, { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg" }, body: Buffer.from([255, 216, 255, 1, 2]) });
    const image = (await img.json()).image;
    const t = await ok("targets", "POST", { type: "S3", name: "Sim", host: sim.url, dir: "bucket", user: "SIMKEY", region: "eu-sim", secret: SECRET, publicUrl: sim.url + "/bucket" });
    await ok(`targets/${t.id}/test`, "POST");
    await ok("projects/" + p.id, "PUT", { ...p, scenes: [{ id: "a", name: "A", image, hotspots: [] }], distribution: { targetId: t.id, slug: "kontakt" } });
    sim.files.set("bucket/kontakt/eigene.html", { data: Buffer.from("fremd") });
    await ok(`projects/${p.id}/publish`, "POST", { upload: false });
    await ok(`projects/${p.id}/upload`, "POST", {});
    const blocked = await until(async () => {
      const { job } = await ok(`projects/${p.id}/upload`);
      return job.status === "error" ? job : null;
    });
    assert.equal(blocked.blocked, "folder-exists");
    assert.equal(sim.files.size, 1);
    await ok(`projects/${p.id}/upload`, "POST", { adopt: true });
    await until(async () => (await ok(`projects/${p.id}/upload`)).job.status === "done");
    assert.ok(sim.files.has("bucket/kontakt/index.html"));
    await ok(`projects/${p.id}/unpublish`, "POST", { removeFromTarget: true });
    await until(async () => (await ok(`projects/${p.id}/upload`)).copy === null);
    assert.deepEqual([...sim.files.keys()], ["bucket/kontakt/eigene.html"]);
  } finally {
    await sim.close();
    await server.stop();
  }
});

test("Fund 4: Ohne ausdrückliche Wahl bleibt die Kopie, beim Zurücknehmen und im Papierkorb", async () => {
  const { dist, state, places, tour } = await world();
  tour("A", "haus");
  await finished(dist.afterPublish("A", true));
  const count = places["alt:/a"].size;
  for (const wanted of [undefined, false]) assert.equal(dist.afterUnpublish("A", wanted), null);
  state.A.distribution = { ...state.A.distribution, removeOnUnpublish: true };
  assert.equal(dist.afterUnpublish("A", undefined), null, "Die Voreinstellung allein löscht nichts");
  assert.equal(places["alt:/a"].size, count);
  const source = await readFile(new URL("../server.mjs", import.meta.url), "utf8");
  assert.equal(source.match(/afterUnpublish\(id, options\.removeFromTarget === true\)/g).length, 2);
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /targetCopyChoice\(p\.copy, false\)/, "Der Papierkorb-Dialog zeigt die Wahl, Vorgabe aus");
});

test("Fund 5: Zurücknehmen während des ersten Uploads stoppt ihn und löscht das Hochgeladene", async () => {
  let release, first = true, started;
  const hold = new Promise((r) => (release = r));
  const running = new Promise((r) => (started = r));
  const { dist, state, places, tour } = await world({
    gate: async () => {
      if (!first) return;
      first = false;
      started();
      await hold;
    },
  });
  tour("A", "haus");
  const job = dist.afterPublish("A", true);
  await running;
  const { published, ...draft } = state.A;
  state.A = draft;
  const removal = dist.afterUnpublish("A", true);
  assert.ok(removal, "Es gibt einen Löschauftrag");
  release();
  await finished(job);
  await finished(removal);
  assert.equal(job.status, "aborted");
  assert.equal(removal.status, "done", removal.error);
  assert.equal(places["alt:/a"].size, 0, "Nichts bleibt online");
});

test("Fund 5: „Behalten“ während des Uploads stoppt ihn trotzdem", async () => {
  let release, first = true, started;
  const hold = new Promise((r) => (release = r));
  const running = new Promise((r) => (started = r));
  const { dist, places, tour } = await world({
    gate: async () => {
      if (!first) return;
      first = false;
      started();
      await hold;
    },
  });
  tour("A", "haus");
  const job = dist.afterPublish("A", true);
  await running;
  assert.equal(dist.afterUnpublish("A", false), null);
  release();
  await finished(job);
  assert.equal(job.status, "aborted");
  assert.equal(places["alt:/a"].size, 1);
  assert.ok(dist.copyOf("A"), "Die Oberfläche kennt die Reste");
});

test("Fund 6: Manifest liegt vor der ersten Datei auf der Platte, Abbruch lässt sich löschen", async () => {
  const dir = await temp();
  let started;
  const running = new Promise((r) => (started = r));
  const first = await world({
    dir,
    gate: async () => {
      started();
      await new Promise(() => {}); // Die Übertragung endet nie: wie ein Absturz mitten im Upload.
    },
  });
  first.tour("A", "haus");
  first.dist.afterPublish("A", true);
  await running;
  await new Promise((r) => setTimeout(r, 30));
  const stored = JSON.parse(await readFile(path.join(dir, "uploads.json"), "utf8"));
  assert.ok(Object.keys(stored.manifests.A.files).length > 5, "Alle geplanten Dateien stehen im Manifest");
  assert.equal(stored.manifests.A.files["index.html"], null, "Noch nicht bestätigt");

  // Neustart: Lauf ist abgebrochen, was schon oben liegt, ist bekannt.
  const second = await world({ dir });
  second.tour("A", "haus");
  second.places["alt:/a"] = new Set(["haus/bilder/" + hash + ".jpg"]);
  assert.ok(second.dist.copyOf("A"));
  const removal = second.dist.afterUnpublish("A", true);
  await finished(removal);
  assert.equal(removal.status, "done", removal.error);
  assert.equal(second.places["alt:/a"].size, 0);
  assert.equal(second.dist.copyOf("A"), null);
});

test("Fund 6: Gescheiterter Löschlauf: Manifest bleibt, Wiederholen über die Oberfläche, ehrliche Meldung", async () => {
  let broken = true;
  const { dist, state, places, tour } = await world({ failDelete: () => broken });
  tour("A", "haus");
  await finished(dist.afterPublish("A", true));
  const job = dist.afterUnpublish("A", true);
  await finished(job);
  assert.equal(job.status, "error");
  assert.ok(dist.copyOf("A"), "Manifest bleibt für den nächsten Versuch");
  assert.equal(state.A.distribution.lastUpload.kind, "remove");
  broken = false;
  const sent = [];
  const handled = await dist.projectRoute({ method: "POST" }, {}, new URL("http://x/"), "A", ["api", "projects", "A", "upload", "remove"], {
    send: (res, status, body) => sent.push([status, body]),
    readBody: async () => ({}),
    ip: "",
  });
  assert.ok(handled);
  assert.equal(sent[0][0], 202);
  await finished(sent[0][1].job);
  assert.equal(sent[0][1].job.status, "done");
  assert.equal(places["alt:/a"].size, 0);
  const share = await readFile(new URL("../public/share-ui.js", import.meta.url), "utf8");
  assert.match(share, /Vom Webserver löschen/);
  assert.match(share, /Dateien liegen noch auf dem Webserver/);
  const { unpublishNotice } = await import("../public/share-ui.js");
  assert.doesNotMatch(unpublishNotice({ job: { id: "1" } }, {}), /nicht mehr erreichbar/);
  assert.match(unpublishNotice({}, { url: "x" }), /bleibt online/);
});

test("Abbruch: Laufender Upload endet nach der aktuellen Datei", async () => {
  let release, first = true, started;
  const hold = new Promise((r) => (release = r));
  const running = new Promise((r) => (started = r));
  const { dist, places, state, tour } = await world({
    gate: async () => {
      if (!first) return;
      first = false;
      started();
      await hold;
    },
  });
  tour("A", "haus");
  const job = dist.afterPublish("A", true);
  await running;
  await dist.projectRoute({ method: "POST" }, {}, new URL("http://x/"), "A", ["api", "projects", "A", "upload", "cancel"], { send: () => {}, readBody: async () => ({}), ip: "" });
  release();
  await finished(job);
  assert.equal(job.status, "aborted");
  assert.equal(places["alt:/a"].size, 1);
  assert.equal(state.A.distribution.lastUpload.status, "aborted");
});

test("Fund 7: FTPS: 550 auf DELE zählt nur, wenn die Datei wirklich weg ist", async (t) => {
  const cert = testCertificate();
  if (!cert) return t.skip("openssl fehlt");
  const sim = await ftpsSim({ cert, user: "u", password: SECRET });
  const previous = process.env.NODE_EXTRA_CA_CERTS;
  const { default: tls } = await import("node:tls");
  const original = tls.connect;
  tls.connect = (options, ...rest) => original({ ...options, ca: cert.cert }, ...rest);
  try {
    const client = await connectTarget({ type: "FTPS", host: "localhost", port: sim.port, user: "u", dir: "/web" }, SECRET);
    await client.mkdirp("");
    assert.equal(await client.exists("eg"), false);
    await client.mkdirp("eg");
    assert.equal(await client.exists("eg"), true);
    await client.put("eg/a.txt", Buffer.from("a"));
    await client.put("eg/b.txt", Buffer.from("b"));
    sim.locked.add("/web/eg/a.txt");
    await assert.rejects(client.del("eg/a.txt"), /nicht löschbar/);
    assert.ok(sim.files.has("/web/eg/a.txt"));
    await client.del("eg/fehlt.txt"); // wirklich nicht da: kein Fehler
    await client.del("eg/b.txt");
    assert.ok(!sim.files.has("/web/eg/b.txt"));
    await client.close();
  } finally {
    tls.connect = original;
    if (previous !== undefined) process.env.NODE_EXTRA_CA_CERTS = previous;
    await sim.close();
  }
});

test("Fund 8: Link-Local in allen Schreibweisen, Eingaben aller Zielarten abgelehnt", () => {
  for (const address of ["169.254.169.254", "169.254.0.1", "fe80::1", "FE80::1", "febf::1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:a9fe:a9fe", "[fe80::1]", "fe80::1%en0"])
    assert.ok(linkLocal(address), address);
  for (const address of ["127.0.0.1", "10.0.0.1", "::1", "fec0::1", "example.test", "169.254.example.test"]) assert.ok(!linkLocal(address), address);
  assert.ok(forbiddenHost("metadata.google.internal."));
  const base = { name: "m", user: "u", dir: "/w", publicUrl: "https://x.test/w" };
  for (const type of ["SFTP", "FTPS"])
    for (const host of ["169.254.169.254", "fe80::1", "metadata.google.internal"])
      assert.throws(() => cleanTarget({ ...base, type, host }), /Link-Local/, type + host);
  for (const type of ["S3", "WebDAV"])
    for (const host of ["https://169.254.169.254/x", "https://[fe80::1]/x", "https://[::ffff:169.254.169.254]/x", "https://metadata.google.internal", "https://2852039166/x"])
      assert.throws(() => cleanTarget({ ...base, dir: "bucket", type, host }), /Link-Local/, type + host);
  for (const publicUrl of ["http://169.254.169.254/latest", "http://[fe80::1]/x", "http://2852039166/"])
    assert.throws(() => cleanTarget({ ...base, type: "SFTP", host: "web.test", publicUrl }), /Link-Local/, publicUrl);
});

test("Fund 8: Auflösung vor jeder Verbindung, Lookup-Fehler gehen nicht still durch", async () => {
  const toLinkLocal = async () => [{ address: "169.254.169.254", family: 4 }];
  const mixed = async () => [{ address: "127.0.0.1", family: 4 }, { address: "fe80::1", family: 6 }];
  const failing = async () => {
    throw Object.assign(Error("kaputt"), { code: "ENOTFOUND" });
  };
  await assert.rejects(resolveChecked("name.test", { lookup: toLinkLocal }), /Link-Local/);
  await assert.rejects(resolveChecked("name.test", { lookup: mixed }), /Link-Local/);
  await assert.rejects(resolveChecked("name.test", { lookup: failing }), /kaputt/);
  await assert.rejects(resolveChecked("name.test", { lookup: async () => [] }), /nicht auflösbar/);
  await assert.rejects(guardedFetch("http://name.test/", {}, { lookup: toLinkLocal }), /Link-Local/);
  await assert.rejects(guardedFetch("http://name.test/", {}, { lookup: failing }), /kaputt/);
  await assert.rejects(guardedFetch("http://169.254.169.254/"), /Link-Local/);
  await assert.rejects(guardedFetch("http://[::ffff:a9fe:a9fe]/"), /Link-Local/);

  const http = { dir: "bucket", user: "SIMKEY", region: "eu-sim" };
  for (const [type, extra] of [["S3", http], ["WebDAV", { user: "u" }]]) {
    const client = await connectTarget({ type, host: "http://name.test", ...extra }, SECRET, { lookup: toLinkLocal });
    await assert.rejects(client.put("a.txt", Buffer.from("a"), "text/plain"), /Link-Local/, type);
  }
  const server = { host: "name.test", port: 2, user: "u", dir: "/w", auth: "password" };
  await assert.rejects(connectTarget({ type: "FTPS", ...server }, SECRET, { lookup: toLinkLocal }), /Link-Local/);
  await assert.rejects(connectTarget({ type: "SFTP", ...server }, SECRET, { lookup: toLinkLocal }), /Link-Local/);
  await assert.rejects(connectTarget({ type: "FTPS", ...server }, SECRET, { lookup: failing }), /nicht erreichbar/);
  await assert.rejects(connectTarget({ type: "SFTP", ...server }, SECRET, { lookup: failing }), /nicht erreichbar/);
  await assert.rejects(connectTarget({ type: "SFTP", ...server, host: "169.254.169.254" }, SECRET), /Link-Local/);
  await assert.rejects(connectTarget({ type: "FTPS", ...server, host: "169.254.169.254" }, SECRET), /Link-Local/);
});

test("Fund 8: Verbunden wird mit der geprüften Adresse, nicht mit einer zweiten Auflösung", async (t) => {
  const seen = [];
  const lookup = async (host) => {
    seen.push(host);
    return [{ address: "127.0.0.1", family: 4 }];
  };
  const dav = await davSim({ password: SECRET });
  try {
    const client = await connectTarget({ type: "WebDAV", host: `http://dienst.test:${dav.port}/dav`, user: "dav" }, SECRET, { lookup });
    await client.put("a.txt", Buffer.from("a"), "text/plain");
    assert.deepEqual(seen, ["dienst.test"]);
    assert.ok(dav.files.has("a.txt"));
  } finally {
    await dav.close();
  }
  const sim = await sftpSim({ user: "u", password: SECRET });
  if (!sim) return t.skip("ssh2 ist nicht installiert");
  try {
    const { HostKeyError } = await import("../transfer.mjs");
    await assert.rejects(connectTarget({ type: "SFTP", host: "dienst.test", port: sim.port, user: "u", dir: "/web", auth: "password" }, SECRET, { lookup }), HostKeyError);
  } finally {
    await sim.close();
  }
});

test("Fund 8: Test prüft auch die öffentliche Adresse", async () => {
  const key = parseSecretKey(generateSecretKey());
  const settings = await createSettings(await temp(), { secretKey: key });
  const t = await settings.save(null, { type: "WebDAV", name: "D", host: "https://dav.test", user: "u", secret: SECRET, publicUrl: "https://web.test" });
  const client = { mkdirp: async () => {}, put: async () => {}, del: async () => {}, close: async () => {} };
  const result = await settings.test(t.id, { connect: async () => client, lookup: async () => [{ address: "169.254.169.254", family: 4 }] });
  assert.equal(result.status, "error");
  assert.match(result.message, /Link-Local/);
});

test("Fund 9: Wird während des Tests gespeichert, gilt das Ergebnis nicht für die neue Fassung", async () => {
  const key = parseSecretKey(generateSecretKey());
  const settings = await createSettings(await temp(), { secretKey: key });
  const input = { type: "WebDAV", name: "D", host: "https://dav.test", user: "u", secret: SECRET, publicUrl: "https://web.test" };
  const t = await settings.save(null, input);
  const client = {
    mkdirp: async () => {},
    put: async () => {
      await settings.save(t.id, { ...input, publicUrl: "https://anders.test", secret: SECRET });
    },
    del: async () => {},
    close: async () => {},
  };
  const test = await settings.test(t.id, { connect: async () => client, fetcher: async () => new Response(`Helios Verbindungstest x`) });
  assert.equal(test.status, "error");
  assert.equal(settings.target(t.id).lastCheck, undefined, "Die neue Fassung bleibt ungeprüft");
  const passing = { ...client, put: async (name, data) => void (client.seen = data.toString()) };
  const ok = await settings.test(t.id, { connect: async () => passing, fetcher: async () => new Response(client.seen) });
  assert.equal(ok.status, "ok", ok.message);
});
