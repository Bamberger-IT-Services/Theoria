import { createHash } from "node:crypto";
import { MAX_FLOORS, MAX_ROOMS, publicView } from "./public/project-state.js";
import { FONT_KEYS, LOOK_KEYS } from "./public/tour-logic.js";
const imagePattern =
  /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const imageRefPattern = /^\/bilder\/[0-9a-f]{64}\.(jpg|png|webp)$/;
export const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
export const isImageRef = (value) => typeof value === "string" && imageRefPattern.test(value);
/** Art eines Bildes aus den ersten Bytes, sonst null. */
export function sniffImage(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}
/** Prüft ein eingebettetes Bild (data:-Adresse). */
export function validateImage(value) {
  if (value === undefined || value === null || value === "") return;
  if (typeof value !== "string") throw Error("Ungültige Bilddatei.");
  const match = imagePattern.exec(value);
  if (!match)
    throw Error("Nur eingebettete JPEG-, PNG- oder WebP-Dateien sind erlaubt.");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > MAX_IMAGE_BYTES)
    throw Error("Bild zu groß (maximal 24 MB).");
  if (sniffImage(bytes) !== (match[1] === "jpeg" ? "jpg" : match[1]))
    throw Error("Bildinhalt passt nicht zum Dateiformat.");
}
/** Bildfeld im Projekt: Verweis auf eine Bilddatei; ältere Clients senden noch eingebettete Bilder. */
function validateImageField(value) {
  if (!isImageRef(value)) validateImage(value);
}
/** Alle gesetzten Bildfelder eines Entwurfs oder veröffentlichten Stands. */
export function imageRefs(p) {
  return [
    p?.floorplan, // nur noch in Altbeständen vor dem Umzug
    ...(p?.floors || []).map((f) => f?.image),
    ...(p?.scenes || []).flatMap((s) => [s?.image, s?.thumb]),
  ].filter(Boolean);
}
/** Felder, die der Editor speichern darf; alles andere bleibt Sache des Servers. */
const DRAFT_FIELDS = ["title", "objectId", "unitId", "address", "details", "settings", "scenes", "floors", "rooms", "distribution", "export"];
export function draftFields(input) {
  return Object.fromEntries(
    DRAFT_FIELDS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]),
  );
}
const text = (value, max) => typeof value === "string" && !!value.trim() && value.length <= max;
const inRange = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;
const validId = (value) => typeof value === "string" && !!value && value.length <= 100;
function validateCalib(calib) {
  if (calib === undefined) return;
  if (!calib || typeof calib !== "object" || !inRange(calib.offset, 360))
    throw Error("Ungültige Ausrichtung.");
}
function uniqueIds(list, message) {
  if (new Set(list.map((item) => item?.id)).size !== list.length) throw Error(message);
}
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
export const ENQUIRY_MODES = ["service", "mail", "off"];
const MAIL_PATTERN = /^[^\s@<>"'?&#%,;:()\\]+@[^\s@<>"'?&#%,;:()\\]+\.[^\s@<>"'?&#%,;:()\\]+$/;
/** Upload je Rundgang. lastUpload gehört dem Server, er nimmt den Wert des Clients nie an. */
function validateDistribution(d) {
  if (d === undefined) return;
  if (!d || typeof d !== "object" || Array.isArray(d)) throw Error("Ungültige Upload-Einstellungen.");
  if (d.targetId !== undefined && d.targetId !== "" && !validId(d.targetId)) throw Error("Ungültiges Ziel.");
  if (d.slug !== undefined && d.slug !== "" && !(typeof d.slug === "string" && SLUG_PATTERN.test(d.slug)))
    throw Error("Der Unterordner darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten.");
  for (const key of ["autoUpdate", "removeOnUnpublish"])
    if (d[key] !== undefined && typeof d[key] !== "boolean") throw Error("Ungültige Upload-Einstellungen.");
}
function validateExport(x) {
  if (x === undefined) return;
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("Ungültige Export-Einstellungen.");
  if (x.enquiry !== undefined && !ENQUIRY_MODES.includes(x.enquiry)) throw Error("Unbekannte Einstellung für das Anfrageformular.");
  if (x.mail !== undefined && x.mail !== "" && !(typeof x.mail === "string" && x.mail.length <= 254 && MAIL_PATTERN.test(x.mail)))
    throw Error("Bitte eine gültige E-Mail-Adresse für Anfragen angeben.");
}
function validateRooms(rooms) {
  if (rooms === undefined) return;
  if (!Array.isArray(rooms) || rooms.length > MAX_ROOMS) throw Error("Ungültige Raumliste.");
  for (const r of rooms)
    if (
      !r ||
      !validId(r.id) ||
      !text(r.name, 150) ||
      (r.area !== undefined && (typeof r.area !== "string" || r.area.length > 50)) ||
      (r.source !== undefined && !["manual", "ai"].includes(r.source))
    )
      throw Error("Ungültiger Raum.");
  uniqueIds(rooms, "Raumkennungen müssen eindeutig sein.");
}
function validateFloors(floors) {
  if (floors === undefined) return;
  if (!Array.isArray(floors) || floors.length > MAX_FLOORS) throw Error("Ungültige Geschossliste.");
  for (const f of floors) {
    if (
      !f ||
      !validId(f.id) ||
      !text(f.name, 100) ||
      (f.short !== undefined && !text(f.short, 6))
    )
      throw Error("Ungültiges Geschoss.");
    validateImageField(f.image);
    validateCalib(f.calib);
  }
  uniqueIds(floors, "Geschosskennungen müssen eindeutig sein.");
}
export function validate(p) {
  if (!p || typeof p !== "object" || Array.isArray(p))
    throw Error("Ungültiges Projekt.");
  if (typeof p.title !== "string" || !p.title.trim() || p.title.length > 200)
    throw Error("Titel fehlt oder ist zu lang.");
  for (const key of ["objectId", "unitId", "address", "details"])
    if (
      p[key] !== undefined &&
      (typeof p[key] !== "string" ||
        p[key].length > (key === "details" ? 5000 : 500))
    )
      throw Error("Ungültiges Feld: " + key);
  if (
    !p.settings ||
    typeof p.settings !== "object" ||
    Array.isArray(p.settings)
  )
    throw Error("Freigabeeinstellungen fehlen.");
  for (const key of [
    "showDetails",
    "showAddress",
    "showFloorplan",
    "enquiriesEnabled",
  ])
    if (p.settings[key] !== undefined && typeof p.settings[key] !== "boolean")
      throw Error("Freigaben müssen Wahrheitswerte sein.");
  if (p.settings.look !== undefined && !LOOK_KEYS.includes(p.settings.look))
    throw Error("Unbekannte Darstellung.");
  if (p.settings.font !== undefined && !FONT_KEYS.includes(p.settings.font))
    throw Error("Unbekannte Schrift.");
  validateRooms(p.rooms);
  validateFloors(p.floors);
  validateDistribution(p.distribution);
  validateExport(p.export);
  if (!Array.isArray(p.scenes) || p.scenes.length > 100)
    throw Error("Ungültige Raumliste.");
  if (p.scenes.some((s) => !s || typeof s !== "object"))
    throw Error("Ungültiger Raum.");
  const ids = new Set(p.scenes.map((s) => s.id));
  const roomIds = new Set(p.rooms?.map((r) => r.id));
  const floorIds = new Set(p.floors?.map((f) => f.id));
  if (ids.size !== p.scenes.length)
    throw Error("Raumkennungen müssen eindeutig sein.");
  for (const s of p.scenes) {
    if (
      typeof s.id !== "string" ||
      !s.id ||
      s.id.length > 100 ||
      typeof s.name !== "string" ||
      !s.name.trim() ||
      s.name.length > 150 ||
      !Array.isArray(s.hotspots) ||
      s.hotspots.length > 200
    )
      throw Error("Ungültiger Raum.");
    validateImageField(s.image);
    validateImageField(s.thumb);
    for (const key of ["yaw", "pitch"])
      if (
        s[key] !== undefined &&
        (!Number.isFinite(s[key]) ||
          Math.abs(s[key]) > (key === "yaw" ? 360 : 90))
      )
        throw Error("Ungültige Blickrichtung.");
    if (
      s.plan &&
      (!Number.isFinite(s.plan.x) ||
        !Number.isFinite(s.plan.y) ||
        s.plan.x < 0 ||
        s.plan.x > 1 ||
        s.plan.y < 0 ||
        s.plan.y > 1)
    )
      throw Error("Raumposition muss im Grundriss liegen.");
    if (s.planSource !== undefined && !["manual", "ai"].includes(s.planSource))
      throw Error("Unbekannte Herkunft der Position.");
    if (s.roomId !== undefined && !roomIds.has(s.roomId)) throw Error("Der Raum fehlt.");
    if (s.floorId !== undefined && !floorIds.has(s.floorId)) throw Error("Das Geschoss fehlt.");
    validateCalib(s.calib);
    const hotspotIds = new Set();
    for (const h of s.hotspots) {
      if (
        !h ||
        typeof h.id !== "string" ||
        hotspotIds.has(h.id) ||
        typeof h.label !== "string" ||
        !h.label.trim() ||
        h.label.length > 150 ||
        !Number.isFinite(h.yaw) ||
        Math.abs(h.yaw) > 360 ||
        !Number.isFinite(h.pitch) ||
        Math.abs(h.pitch) > 90 ||
        !["nav", "info"].includes(h.type)
      )
        throw Error("Ungültiger Hotspot.");
      hotspotIds.add(h.id);
      if (h.type === "nav" && !ids.has(h.target))
        throw Error("Zielraum fehlt.");
      if (
        h.text !== undefined &&
        (typeof h.text !== "string" || h.text.length > 5000)
      )
        throw Error("Informationstext zu lang.");
      if (
        h.reverseId !== undefined &&
        (h.type !== "nav" ||
          typeof h.reverseId !== "string" ||
          !h.reverseId ||
          h.reverseId.length > 100)
      )
        throw Error("Ungültiger Rückweg.");
      if (h.reverseAuto !== undefined && (h.type !== "nav" || h.reverseAuto !== true))
        throw Error("Ungültiger Rückweg.");
    }
  }
  return p;
}

/**
 * Öffentlicher Stand eines Projekts ohne Zeitstempel. Dieselbe Abbildung nutzt
 * POST /publish (plus publishedAt) und der Vergleich „Entwurf geändert“; der Editor
 * rechnet mit publicView, deshalb ist das keine Nachbildung, sondern dieselbe Funktion.
 */
export const publicSnapshot = (p) => structuredClone(publicView(p));

const MIGRATED_FLOOR = { id: "eg", name: "Erdgeschoss", short: "EG" };
/**
 * Entwurf oder veröffentlichter Stand mit floorplan: Der Grundriss wird zum Geschoss
 * „Erdgeschoss“, platzierte Standorte gehören dorthin. Beide bekommen dieselbe Kennung,
 * damit der Vergleich mit dem veröffentlichten Stand gleich bleibt.
 */
export function migrateFloorplan(p) {
  if (!p || typeof p !== "object" || !Object.hasOwn(p, "floorplan")) return p;
  const { floorplan, ...rest } = p;
  if (rest.floors) return rest;
  if (!floorplan) return { ...rest, floors: [] };
  return {
    ...rest,
    floors: [{ ...MIGRATED_FLOOR, image: floorplan }],
    scenes: Array.isArray(p.scenes)
      ? p.scenes.map((s) => (s?.plan && !s.floorId ? { ...s, floorId: MIGRATED_FLOOR.id } : s))
      : p.scenes,
  };
}
/** Ältere Stände aufs aktuelle Format bringen; reine Umformung ohne Dateizugriff. */
export function migrateProject(p) {
  const next = migrateFloorplan(p);
  return p.published ? { ...next, published: migrateFloorplan(p.published) } : next;
}

// Die Reihenfolge der Felder zählt nicht: Migrierte Stände sind anders aufgebaut als neue.
const sortedKeys = (_, value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value;

// Fingerabdrücke je Objektstand zwischenspeichern: Ein PUT ersetzt das
// Projektobjekt, ein Veröffentlichen das published-Objekt. So wird jeder Stand
// höchstens einmal gehasht, auch wenn die Übersicht oft geladen wird.
const fingerprints = new WeakMap();
function fingerprint(object, project) {
  if (!fingerprints.has(object)) {
    const { publishedAt, poster, ...rest } = project ? publicSnapshot(project) : object;
    // Stände ohne Grundriss: Das alte publicSnapshot schrieb floorplan: undefined, die Datei
    // hat dann weder floorplan noch floors, und der Umzug erkennt daran nichts.
    rest.floors ??= [];
    fingerprints.set(
      object,
      createHash("sha256").update(JSON.stringify(rest, sortedKeys)).digest("hex"),
    );
  }
  return fingerprints.get(object);
}

/** true, wenn der Entwurf vom veröffentlichten Stand abweicht. */
export function draftChanged(p) {
  if (!p?.published) return false;
  try {
    return fingerprint(p, p) !== fingerprint(p.published);
  } catch {
    return true;
  }
}
