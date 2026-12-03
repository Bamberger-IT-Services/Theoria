// Export des veröffentlichten Stands: statische Website oder einzelne HTML-Datei.
// Das Paket entsteht nur aus project.published. Felder werden einzeln übernommen und
// Kennungen neu vergeben: Entwurf, Anfragen, Helios-Zuordnung und interne IDs kommen
// gar nicht erst hinein. Dieselbe Dateiliste nutzt der Upload auf Veröffentlichungsziele.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { imageRefs, isImageRef } from "./domain.mjs";
import { slugOf } from "./public/project-state.js";

/** Viewer-Bundle: was public/viewer.js wirklich lädt. test/teilen.test.mjs prüft die Liste. */
export const VIEWER_MODULES = [
  "viewer.js",
  "pano.js",
  "icons.js",
  "tour-logic.js",
  "project-state.js",
  "three.module.js",
  "three.core.js",
];
const MAX_ZIP_BYTES = 0xfffffff0; // ohne ZIP64
const TEXT = /(\.(html|css|js|json|txt|svg)|\.htaccess)$/;
const CSP_BASE = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
];
const CSP_END = ["object-src 'none'", "base-uri 'none'", "form-action 'none'"];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Zeichenketten in <script>-Blöcken: </script> und <!-- dürfen nicht vorkommen. */
const scriptSafe = (json) => json.replace(/</g, "\\u003c");

/** Wie sich das Anfrageformular im Paket verhält. Gibt es im Stand keins, gibt es auch hier keins. */
export function enquiryMode(project, type, publicBase) {
  const wanted = project.export?.enquiry || "off";
  if (!project.published?.settings?.enquiriesEnabled || wanted === "off") return { mode: "off" };
  if (wanted === "mail") return project.export?.mail ? { mode: "mail", mail: project.export.mail } : { mode: "off" };
  // Eine Datei auf dem USB-Stick hat keinen Ursprung, den der Dienst per CORS zulassen könnte.
  if (type === "html" || !publicBase) return { mode: "off" };
  return { mode: "service", endpoint: `${publicBase}/api/public/${encodeURIComponent(project.publicId)}/enquiries` };
}

/**
 * Stand für tour.json. image(ref) liefert die Adresse im Paket.
 * Nur aufgezählte Felder, damit auch ältere Stände nichts Unbekanntes mitbringen.
 */
export function exportTour(project, enquiry, image) {
  const pub = project.published;
  const numbered = (list, prefix) => new Map((list || []).map((item, i) => [item.id, prefix + (i + 1)]));
  const sceneIds = numbered(pub.scenes, "s"),
    roomIds = numbered(pub.rooms, "r"),
    floorIds = numbered(pub.floors, "f");
  const calib = (c) => (c ? { offset: c.offset } : undefined);
  let hotspot = 0;
  const tour = {
    title: pub.title,
    details: pub.details ?? null,
    address: pub.address ?? null,
    settings: {
      enquiriesEnabled: enquiry.mode === "service",
      showDetails: !!pub.settings?.showDetails,
      showAddress: !!pub.settings?.showAddress,
      showFloorplan: !!pub.settings?.showFloorplan,
      look: pub.settings?.look,
      font: pub.settings?.font,
    },
    rooms: pub.rooms?.map((r) => ({ id: roomIds.get(r.id), name: r.name })),
    floors: (pub.floors || []).map((f) => ({
      id: floorIds.get(f.id),
      name: f.name,
      short: f.short,
      image: image(f.image),
      calib: calib(f.calib),
    })),
    scenes: pub.scenes.map((s) => ({
      id: sceneIds.get(s.id),
      name: s.name,
      image: image(s.image),
      yaw: s.yaw,
      pitch: s.pitch,
      plan: s.plan ? { x: s.plan.x, y: s.plan.y } : undefined,
      roomId: roomIds.get(s.roomId),
      floorId: floorIds.get(s.floorId),
      calib: calib(s.calib),
      hotspots: (s.hotspots || []).map((h) => ({
        id: "h" + ++hotspot,
        type: h.type,
        label: h.label,
        text: h.type === "info" ? h.text : undefined,
        target: h.type === "nav" ? sceneIds.get(h.target) : undefined,
        yaw: h.yaw,
        pitch: h.pitch,
      })),
    })),
  };
  if (pub.poster) tour.poster = image(pub.poster);
  if (enquiry.mode === "service") tour.enquiry = { endpoint: enquiry.endpoint };
  if (enquiry.mode === "mail")
    tour.enquiry = { mailto: `mailto:${enquiry.mail}?subject=${encodeURIComponent("Anfrage zu " + pub.title)}` };
  return tour;
}

function connectSources(enquiry) {
  return ["'self'", ...(enquiry.endpoint ? [new URL(enquiry.endpoint).origin] : [])].join(" ");
}
const metaCsp = (enquiry) => [...CSP_BASE, "connect-src " + connectSources(enquiry), ...CSP_END].join("; ");

function indexHtml(project, enquiry) {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1d2d3d">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(metaCsp(enquiry))}">
<title>${escapeHtml(project.published.title)} · 360°-Rundgang</title>
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="style.css">
</head>
<body class="tour-mode" data-tour-start data-tour-src="tour.json">
<main id="app"><p class="tour-message">Rundgang wird geladen …</p></main>
<script type="module" src="viewer.js"></script>
</body>
</html>
`;
}

/** .htaccess für Apache-Webspace: dieselbe strenge CSP wie der Dienst, Einbetten nur für eingetragene Domains. */
export function htaccess(enquiry, embedOrigins = []) {
  const csp = [
    ...CSP_BASE,
    "connect-src " + connectSources(enquiry),
    ...CSP_END,
    "frame-ancestors " + ["'self'", ...embedOrigins].join(" "),
  ].join("; ");
  return `# Erzeugt von Helios Rundgänge. Gilt nur für diesen Ordner.
DirectoryIndex index.html
Options -Indexes

<IfModule mod_headers.c>
  Header set Content-Security-Policy "${csp}"
  Header set X-Content-Type-Options "nosniff"
  Header set Referrer-Policy "same-origin"
  Header set Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
</IfModule>

<IfModule mod_mime.c>
  AddType text/javascript .js
  AddType font/woff2 .woff2
  AddType image/webp .webp
</IfModule>

<IfModule mod_expires.c>
  ExpiresActive On
  ExpiresByType image/jpeg "access plus 30 days"
  ExpiresByType image/png "access plus 30 days"
  ExpiresByType image/webp "access plus 30 days"
</IfModule>
`;
}

function readme(project, enquiry) {
  const stand = project.published.publishedAt?.slice(0, 10) || "";
  const form = {
    off: "Das Anfrageformular ist in diesem Paket ausgeblendet.",
    mail: "Statt des Formulars öffnet ein Link das E-Mail-Programm der Besucher.",
    service: "Das Anfrageformular sendet an den Dienst, aus dem dieses Paket stammt. Die Domain dieser Website muss dort als erlaubte Einbettungs-Domain eingetragen sein.",
  }[enquiry.mode];
  return `${project.published.title}
360°-Rundgang, veröffentlichter Stand${stand ? " vom " + stand : ""}

So bringst du den Rundgang ins Netz
- Den ganzen Ordner auf den Webserver kopieren, auch die versteckte Datei .htaccess.
- Aufrufen: https://IHRE-DOMAIN.DE/ORDNER/ (mit Schrägstrich am Ende).
- Der Rundgang braucht keine Datenbank und kein PHP und läuft in jedem Unterordner.
- Per Doppelklick lässt sich index.html nicht öffnen: Browser laden Skripte von der
  Festplatte nicht. Dafür gibt es die einzelne HTML-Datei.

Inhalt
- index.html, viewer.js und weitere .js-Dateien: Besucheransicht
- three.module.js, three.core.js: Three.js (MIT-Lizenz, siehe THREE-LICENSE.txt)
- style.css, fonts/: Gestaltung und Schriften
- tour.json: der veröffentlichte Rundgang
- bilder/: Panoramen und Grundrisse
- .htaccess: Sicherheitsheader für Apache; unter nginx siehe Anleitung

${form}

Eine Kopie aktualisiert sich nicht und lässt sich nicht zentral zurücknehmen. Nach
Änderungen neu exportieren und die alten Dateien ersetzen.
`;
}

/** Schriftdateien, die style.css nennt; Adressen im Paket sind relativ. */
function cssFonts(css) {
  return [...new Set([...css.matchAll(/url\("\/fonts\/([a-z0-9._-]+\.woff2)"\)/gi)].map((m) => m[1]))];
}
async function checkedImage(images, ref) {
  if (!isImageRef(ref)) throw Error("Ein Bild im veröffentlichten Stand ist kein Verweis. Bitte neu veröffentlichen.");
  const file = images.fileOf(ref);
  try {
    return { file, size: (await stat(file)).size };
  } catch (e) {
    if (e.code === "ENOENT") throw Error("Ein Bild des veröffentlichten Stands fehlt auf dem Server.");
    throw e;
  }
}
/** Das Vorschaubild ist kein öffentlicher Verweis (/bilder/), gehört im Paket aber dazu. */
const publishedRefs = (pub) => [...new Set([...imageRefs(pub), ...(pub.poster ? [pub.poster] : [])])];

/**
 * Dateiliste der statischen Website. Reihenfolge wie beim Upload: Erst die Bilder,
 * zuletzt tour.json und index.html, damit nie eine Seite auf fehlende Dateien zeigt.
 * Eintrag: { path, hash, size, data | file }.
 */
export async function packageEntries(project, { root, images, publicBase, embedOrigins = [] }) {
  if (!project.published) throw Object.assign(Error("Bitte zuerst veröffentlichen."), { status: 409 });
  const enquiry = enquiryMode(project, "zip", publicBase);
  const publicDir = path.join(root, "public");
  const text = (name, value) => {
    const data = Buffer.from(value);
    return { path: name, data, hash: sha256(data), size: data.length };
  };
  const file = async (name, source) => {
    const data = await readFile(source);
    return { path: name, data, hash: sha256(data), size: data.length };
  };
  const pictures = [];
  for (const ref of publishedRefs(project.published)) {
    const name = path.basename(ref);
    const { file: source, size } = await checkedImage(images, ref);
    pictures.push({ path: "bilder/" + name, file: source, size, hash: path.parse(name).name });
  }
  const css = await readFile(path.join(publicDir, "style.css"), "utf8");
  const fonts = await Promise.all(cssFonts(css).map((f) => file("fonts/" + f, path.join(publicDir, "fonts", f))));
  const modules = await Promise.all(VIEWER_MODULES.map((m) => file(m, path.join(publicDir, m))));
  const tour = exportTour(project, enquiry, (ref) => "bilder/" + path.basename(ref));
  return [
    ...pictures,
    ...fonts,
    ...modules,
    text("style.css", css.replaceAll('url("/fonts/', 'url("fonts/')),
    await file("favicon.svg", path.join(publicDir, "brand", "favicon.svg")),
    await file("THREE-LICENSE.txt", path.join(root, "THREE-LICENSE.txt")),
    text("LIESMICH.txt", readme(project, enquiry)),
    text(".htaccess", htaccess(enquiry, embedOrigins)),
    text("tour.json", JSON.stringify(tour)),
    text("index.html", indexHtml(project, enquiry)),
  ];
}

const dosDate = (d) => ({
  time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
});
/**
 * Schreibt ein ZIP stückweise: Ein Eintrag liegt höchstens einmal im Speicher (Bilder bis 24 MB).
 * Größen stehen im lokalen Kopf, das mögen auch einfache Entpacker. Bilder sind schon
 * komprimiert und bleiben unverändert, Texte werden gepackt.
 */
export async function writeZip(entries, folder, write, date = new Date()) {
  if (entries.reduce((sum, e) => sum + e.size, 0) > MAX_ZIP_BYTES)
    throw Object.assign(Error("Das Paket ist für ein ZIP zu groß (über 4 GB)."), { status: 413 });
  const { time, date: day } = dosDate(date);
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const raw = entry.data ?? (await readFile(entry.file));
    const pack = TEXT.test(entry.path);
    const body = pack ? deflateRawSync(raw) : raw;
    const name = Buffer.from(folder + "/" + entry.path);
    const fixed = Buffer.alloc(26);
    fixed.writeUInt16LE(20, 0); // Version
    fixed.writeUInt16LE(0x0800, 2); // Namen in UTF-8
    fixed.writeUInt16LE(pack ? 8 : 0, 4);
    fixed.writeUInt16LE(time, 6);
    fixed.writeUInt16LE(day, 8);
    fixed.writeUInt32LE(crc32(raw), 10);
    fixed.writeUInt32LE(body.length, 14);
    fixed.writeUInt32LE(raw.length, 18);
    fixed.writeUInt16LE(name.length, 22);
    await write(Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), fixed, name]));
    await write(body);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6); // externe Attribute: normale Datei
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 3]), fixed, tail, name]));
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  await write(directory);
  await write(end);
}

/** Importe auf Namen ohne Pfad umstellen: Aus einer data:-Adresse gibt es keine relativen Pfade. */
function bareImports(source) {
  return source.replace(/((?:from|import)\s*)(['"])\.\/([\w.-]+\.js)\2/g, '$1"helios/$3"');
}
const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
const hashSource = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/**
 * Einzelne HTML-Datei für USB-Stick und Präsentation: Von der Festplatte laden Browser
 * keine Module nach, deshalb liegen sie als data:-Adressen in einer Import-Map. Jedes Bild
 * steht in einem eigenen Block, eine einzige Zeichenkette für alle wäre zu lang für JSON.parse.
 * Die CSP erlaubt nur die beiden Skripte und den Stil über ihre Prüfsummen.
 */
export async function writeSingleHtml(project, { root, images, publicBase }, write) {
  if (!project.published) throw Object.assign(Error("Bitte zuerst veröffentlichen."), { status: 409 });
  const publicDir = path.join(root, "public");
  const enquiry = enquiryMode(project, "html", publicBase);
  const refs = publishedRefs(project.published);
  const blocks = new Map(refs.map((ref, i) => [ref, "bild-" + (i + 1)]));
  const sources = [];
  for (const ref of refs) sources.push(await checkedImage(images, ref));
  const tour = exportTour(project, enquiry, (ref) => "#" + blocks.get(ref));
  const imports = {};
  for (const name of VIEWER_MODULES) {
    const source = await readFile(path.join(publicDir, name), "utf8");
    imports["helios/" + name] = dataUrl("text/javascript", bareImports(source));
  }
  const importMap = JSON.stringify({ imports });
  const bootstrap = 'import "helios/viewer.js";';
  let css = await readFile(path.join(publicDir, "style.css"), "utf8");
  for (const font of cssFonts(css))
    css = css.replaceAll(`url("/fonts/${font}")`, `url("${dataUrl("font/woff2", await readFile(path.join(publicDir, "fonts", font)))}")`);
  const csp = [
    "default-src 'none'",
    `script-src ${hashSource(importMap)} ${hashSource(bootstrap)} data:`,
    `style-src ${hashSource(css)}`,
    "img-src data:",
    "font-src data:",
    ...CSP_END,
  ].join("; ");
  await write(`<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
<title>${escapeHtml(project.published.title)} · 360°-Rundgang</title>
<style>${css}</style>
</head>
<body class="tour-mode" data-tour-start data-tour-inline="tour-data">
<main id="app"><p class="tour-message">Rundgang wird geladen …</p></main>
<script type="application/json" id="tour-data">${scriptSafe(JSON.stringify(tour))}</script>
`);
  for (const [i, ref] of refs.entries()) {
    const type = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" }[path.extname(ref)];
    const bytes = await readFile(sources[i].file);
    await write(`<script type="text/plain" id="${blocks.get(ref)}">data:${type};base64,`);
    await write(bytes.toString("base64"));
    await write("</script>\n");
  }
  await write(`<script type="importmap">${importMap}</script>
<script type="module">${bootstrap}</script>
</body>
</html>
`);
}

/** Dateiname für den Download: Der Ordnername enthält nur Zeichen, die im Header nichts einschleusen. */
export const exportName = (project) => project.distribution?.slug || slugOf(project.published?.title || project.title);
