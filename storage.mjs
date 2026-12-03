// Ablage unter DATA_DIR: Bilder als eigene Dateien, Anfragen getrennt vom Projektzustand.
//   projects.json   Rundgänge, Bildfelder sind Verweise (/bilder/<sha256>.<art>)
//   enquiries.json  Anfragen je Rundgang-ID
//   images/         Bilddateien; der Name ist der SHA-256 des Inhalts
// Schreibt nur unter DATA_DIR (Container läuft read-only).
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";
import { imageRefs, isImageRef, MAX_IMAGE_BYTES, migrateProject, sniffImage, validateImage } from "./domain.mjs";

const PROJECTS = "projects.json";
const ENQUIRIES = "enquiries.json";
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

const exists = (file) =>
  stat(file).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );

/** Macht ein rename haltbar. Manche Dateisysteme kennen fsync auf Verzeichnissen nicht. */
async function syncDir(dir) {
  let handle;
  try {
    handle = await open(dir, "r");
    await handle.sync();
  } catch (e) {
    if (!["EINVAL", "EPERM", "EISDIR", "ENOTSUP"].includes(e.code)) throw e;
  } finally {
    await handle?.close();
  }
}
async function writeSynced(file, data) {
  const handle = await open(file, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
/** Ersetzt eine Datei in einem Schritt: Wer sie liest, sieht den alten oder den neuen Stand. */
export async function writeAtomic(file, data, tmp = file + ".tmp") {
  try {
    await writeSynced(tmp, data);
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  await syncDir(path.dirname(file));
}

/** Bilder sind inhaltsadressiert: Gleicher Inhalt, gleiche Datei, keine erratbaren Namen. */
export function createImageStore(dir) {
  const root = path.join(dir, "images");
  const tmpName = () => path.join(root, ".tmp-" + randomBytes(8).toString("hex"));
  const fileOf = (ref) => path.join(root, path.basename(ref));
  const refOf = (hash, kind) => `/bilder/${hash}.${kind}`;
  /**
   * Übernimmt die fertige Datei. Eine vorhandene gilt als frisch genutzt. Das Verzeichnis
   * wird sofort haltbar: Ein Verweis in projects.json darf nie vor seiner Datei auf der Platte sein.
   */
  async function place(tmp, ref) {
    const target = fileOf(ref);
    try {
      if (await exists(target)) {
        await rm(tmp, { force: true });
        const now = new Date();
        await utimes(target, now, now);
      } else await rename(tmp, target);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
    await syncDir(root);
    return ref;
  }
  async function put(bytes, declared) {
    const kind = sniffImage(bytes);
    if (!kind) throw Error("Nur JPEG-, PNG- oder WebP-Dateien sind erlaubt.");
    if (declared !== undefined && declared !== MIME[kind])
      throw Error("Bildinhalt passt nicht zum Dateiformat.");
    if (bytes.length > MAX_IMAGE_BYTES) throw Error("Bild zu groß (maximal 24 MB).");
    const tmp = tmpName();
    try {
      await writeSynced(tmp, bytes);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
    return place(tmp, refOf(createHash("sha256").update(bytes).digest("hex"), kind));
  }
  /**
   * Für den Umzug: Base64 stückweise einlesen, ohne das Bild im Speicher zu halten.
   * finish() liefert den Verweis oder null, wenn der Inhalt kein lesbares Bild ist.
   */
  async function stream() {
    const tmp = tmpName(),
      handle = await open(tmp, "w"),
      hash = createHash("sha256");
    let rest = "",
      head = Buffer.alloc(0),
      broken = false,
      closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await handle.close();
    };
    const abort = async () => {
      await close();
      await rm(tmp, { force: true });
    };
    const push = async (text) => {
      const bytes = Buffer.from(text, "base64");
      if (head.length < 16) head = Buffer.concat([head, bytes.subarray(0, 16)]);
      hash.update(bytes);
      await handle.write(bytes);
    };
    return {
      async write(segment) {
        if (broken) return;
        const text = rest + segment.toString("latin1");
        if (!/^[A-Za-z0-9+/=]*$/.test(text)) {
          broken = true;
          return;
        }
        const whole = text.length - (text.length % 4);
        rest = text.slice(whole);
        if (whole) await push(text.slice(0, whole));
      },
      async finish() {
        // Das Padding am Ende ist optional; ein einzelnes Zeichen ergibt kein Byte.
        if (rest.length === 1) broken = true;
        else if (rest && !broken) await push(rest);
        const kind = sniffImage(head);
        if (broken || !kind) {
          await abort();
          return null;
        }
        await handle.sync();
        await close();
        return place(tmp, refOf(hash.digest("hex"), kind));
      },
      abort,
    };
  }
  async function stored(value) {
    if (typeof value !== "string" || !value.startsWith("data:")) return value;
    validateImage(value);
    return put(Buffer.from(value.slice(value.indexOf(",") + 1), "base64"));
  }
  /** Ersetzt in einem Entwurf oder Stand eingebettete Bilder durch Verweise. */
  async function storedState(p) {
    const next = { ...p };
    if (p.floors) next.floors = await Promise.all(p.floors.map(async (f) => ({ ...f, image: await stored(f.image) })));
    if (p.scenes)
      next.scenes = await Promise.all(
        p.scenes.map(async (s) => {
          const scene = { ...s };
          for (const key of ["image", "thumb"]) if (s[key] !== undefined) scene[key] = await stored(s[key]);
          return scene;
        }),
      );
    return next;
  }
  /** Für Speichern älterer Clients und den Umzug. */
  async function internalize(project) {
    const next = await storedState(project);
    if (project.published) next.published = await storedState(project.published);
    return next;
  }
  return {
    root,
    fileOf,
    put,
    stream,
    stored,
    internalize,
    has: async (ref) => isImageRef(ref) && (await exists(fileOf(ref))),
  };
}

const BACKSLASH = 0x5c,
  QUOTE = 0x22,
  COLON = 0x3a,
  COMMA = 0x2c;
const WHITESPACE = new Set([0x20, 0x09, 0x0a, 0x0d]);
const IMAGE_KEYS = new Set(["image", "thumb", "floorplan"]);
const IMAGE_HEAD = /^data:image\/(jpeg|png|webp);base64,$/;
const HEAD_LIMIT = 32;
// Platzhalter für ein Bild, das sich nicht lesen ließ. Beginnt wie ein eingebettetes Bild,
// damit der Stand als alt erkannt wird, auch wenn er sonst nichts Altes enthält.
const UNREADABLE = "data:unlesbar";
/**
 * Liest projects.json stückweise und legt eingebettete Bilder als Dateien ab. Liefert
 * den Text ohne Bilddaten. So braucht der Umzug unabhängig von der Dateigröße wenig
 * Speicher; JSON.parse der alten Datei hätte ein Mehrfaches ihrer Größe gekostet.
 * onImage läuft vor dem ersten Bild. Was hier nicht erkannt wird (etwa von Hand
 * maskierte Zeichen), bleibt stehen und läuft später über internalize.
 */
export async function extractEmbeddedImages(file, store, onImage) {
  const out = [];
  let count = 0,
    inString = false,
    escaped = false,
    last = 0, // letztes Zeichen außerhalb von Zeichenketten
    token = "", // Anfang der laufenden Zeichenkette, für den Feldnamen
    key = "",
    held = null, // zurückgehaltener Anfang eines möglichen Bildes
    image = null;
  try {
    for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
      let i = 0,
        copied = 0;
      // Kopieren statt Teilansicht: Eine Ansicht hielte den ganzen Block im Speicher.
      const flush = (end) => {
        if (end > copied) out.push(Buffer.from(chunk.subarray(copied, end)));
        copied = end;
      };
      while (i < chunk.length) {
        if (image) {
          const quote = chunk.indexOf(QUOTE, i),
            end = quote < 0 ? chunk.length : quote;
          await image.write(chunk.subarray(i, end));
          i = copied = end;
          if (quote < 0) break;
          const ref = await image.finish();
          out.push(Buffer.from(ref ?? UNREADABLE));
          image = null;
          if (ref) count++;
          continue; // das schließende Anführungszeichen läuft unten durch
        }
        const b = chunk[i++];
        if (held) {
          if (b !== QUOTE && b !== BACKSLASH && held.length < HEAD_LIMIT) {
            held.push(b);
            copied = i;
            if (b === COMMA && IMAGE_HEAD.test(String.fromCharCode(...held))) {
              if (!count) await onImage?.();
              held = null;
              image = await store.stream();
            }
            continue;
          }
          out.push(Buffer.from(held));
          held = null;
          copied = i - 1;
        }
        if (!inString) {
          if (b === QUOTE) {
            inString = true;
            token = "";
            if (last === COLON && IMAGE_KEYS.has(key)) {
              flush(i);
              held = [];
            }
          } else if (!WHITESPACE.has(b)) last = b;
        } else if (escaped) escaped = false;
        else if (b === BACKSLASH) escaped = true;
        else if (b === QUOTE) {
          inString = false;
          key = token;
          last = QUOTE;
        } else if (token.length < 16) token += String.fromCharCode(b);
      }
      if (!image && !held) flush(chunk.length);
    }
    if (image || held || inString) throw Error("projects.json ist unvollständig.");
  } catch (e) {
    await image?.abort();
    throw e;
  }
  return { text: Buffer.concat(out).toString("utf8"), count };
}

async function readJson(file, fallback) {
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
  return JSON.parse(raw);
}
async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
/** Kopie der alten Datei. Der Name hängt am Inhalt: Ein Neustart nach Abbruch legt keine zweite an. */
async function backup(dir) {
  const source = path.join(dir, PROJECTS),
    target = path.join(dir, `projects.vor-umzug-${(await fileHash(source)).slice(0, 12)}.json`);
  if (await exists(target)) return;
  const tmp = target + ".tmp";
  await copyFile(source, tmp);
  const handle = await open(tmp, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, target);
  await syncDir(dir);
}
const embedded = (p) => imageRefs(p).some((v) => typeof v === "string" && v.startsWith("data:"));
const isOld = (p) =>
  Object.hasOwn(p, "enquiries") ||
  Object.hasOwn(p, "floorplan") ||
  (p.published && Object.hasOwn(p.published, "floorplan")) ||
  embedded(p) ||
  (p.published && embedded(p.published));
/** Vereinigt Anfragen: Ein abgebrochener Umzug kann sie schon geschrieben haben. */
function mergeEnquiries(known, id, list) {
  const seen = new Set((known[id] || []).map((q) => q.id));
  const fresh = list.filter((q) => !seen.has(q.id));
  if (fresh.length) known[id] = [...(known[id] || []), ...fresh];
}

/**
 * Legt die Bilder eines Stands als Dateien ab. Ein unlesbares Feld fällt weg und wird
 * mit Kennungen gemeldet: Es soll nicht den ganzen Dienst aufhalten, sein Inhalt liegt
 * weiter in der Kopie der alten Datei. Fehler der Platte brechen dagegen ab.
 */
async function moveImages(images, state, report) {
  const settle = async (owner, key, where) => {
    const value = owner[key];
    if (value === undefined || value === null || value === "") return;
    let ref = value;
    try {
      ref = await images.stored(value);
    } catch (e) {
      if (e.syscall) throw e;
    }
    if (isImageRef(ref)) owner[key] = ref;
    else {
      delete owner[key];
      report({ ...where, field: key });
    }
  };
  for (const f of state.floors || []) await settle(f, "image", { floor: f.id });
  for (const s of state.scenes || [])
    for (const key of ["image", "thumb"]) await settle(s, key, { scene: s.id });
}

/**
 * Lädt den Datenstand und bringt ältere Stände ins aktuelle Format.
 * Idempotent: Erkannt wird am Inhalt, ein neuer Stand bleibt unberührt. Unterbrechbar:
 * Bilder und Anfragen entstehen zuerst und schaden nicht, projects.json wird als
 * Letztes in einem Schritt ersetzt. Scheitert etwas, bleibt die alte Datei, wie sie war.
 * Nichts Altes wird gelöscht.
 */
export async function openStorage(dir, { log = () => {} } = {}) {
  const images = createImageStore(dir);
  await mkdir(images.root, { recursive: true });
  // Nur Reste eines unterbrochenen Schreibens; sie sind nirgends verwiesen.
  for (const name of await readdir(images.root))
    if (name.startsWith(".tmp-")) await rm(path.join(images.root, name), { force: true });
  const file = path.join(dir, PROJECTS);
  const enquiries = await readJson(path.join(dir, ENQUIRIES), {});
  if (!(await exists(file))) return { images, projects: {}, enquiries };
  let copied = false;
  const safeguard = async () => {
    if (!copied) await backup(dir);
    copied = true;
  };
  const { text, count } = await extractEmbeddedImages(file, images, safeguard);
  if (!text.trim()) throw Error("projects.json ist leer.");
  const loaded = JSON.parse(text);
  if (!loaded || typeof loaded !== "object" || Array.isArray(loaded))
    throw Error("projects.json enthält keine Rundgänge.");
  if (!count && !Object.values(loaded).some(isOld)) return { images, projects: loaded, enquiries };
  await safeguard();
  const projects = {};
  for (const [id, old] of Object.entries(loaded)) {
    const { enquiries: list, ...rest } = old;
    mergeEnquiries(enquiries, id, list || []);
    const project = migrateProject(rest);
    const report = (stand) => (where) => log("unreadable_field", { project: id, stand, ...where });
    await moveImages(images, project, report("entwurf"));
    if (project.published) {
      await moveImages(images, project.published, report("veroeffentlicht"));
      // Besucher bekommen nur Geschosse mit Grundriss, wie bei publicView.
      if (project.published.floors) project.published.floors = project.published.floors.filter((f) => f.image);
    }
    projects[id] = project;
  }
  await writeAtomic(path.join(dir, ENQUIRIES), JSON.stringify(enquiries));
  await writeAtomic(file, JSON.stringify(projects));
  log("data_migrated", { projects: Object.keys(projects).length, files: count });
  return { images, projects, enquiries };
}

/** Zählt Bilddateien ohne Verweis und Verweise ohne Datei. Löscht nichts. */
export async function auditImages(images, projects) {
  const used = new Set();
  for (const p of Object.values(projects)) {
    for (const ref of imageRefs(p)) used.add(path.basename(ref));
    if (p.published) for (const ref of imageRefs(p.published)) used.add(path.basename(ref));
  }
  const files = new Set((await readdir(images.root)).filter((name) => !name.startsWith(".")));
  let orphans = 0,
    orphanBytes = 0;
  for (const name of files) {
    if (used.has(name)) continue;
    orphans++;
    orphanBytes += (await stat(path.join(images.root, name))).size;
  }
  const missing = [...used].filter((name) => !files.has(name)).length;
  return { files: files.size, orphans, orphanBytes, missing };
}
