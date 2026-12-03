import { createAiService } from "./ai.mjs";
import { validate, publicSnapshot, draftChanged, draftFields, imageRefs, isImageRef, MAX_IMAGE_BYTES, migrateFloorplan } from "./domain.mjs";
import { auditImages, openStorage, writeAtomic } from "./storage.mjs";
import { createAuth, clientIp, ipKey, proxyList } from "./auth.mjs";
import { parseSecretKey, SECRET_KEY_HINT } from "./secrets.mjs";
import { logEvent } from "./log.mjs";
import { createHelp, parseDocsUrl } from "./help.mjs";
import { createSettings } from "./targets.mjs";
import { createDistribution } from "./distribution.mjs";
import http from "node:http";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
function fatal(message) {
  console.error("Helios Rundgänge startet nicht: " + message);
  process.exit(1);
}
const production = env.NODE_ENV === "production";
let secretKey = null;
try {
  secretKey = parseSecretKey(env.SECRET_KEY);
} catch (e) {
  fatal(e.message);
}
if (production && !secretKey)
  fatal(
    "SECRET_KEY fehlt. Im Produktionsbetrieb (NODE_ENV=production) ist er Pflicht. " +
      SECRET_KEY_HINT,
  );
const password = env.EDITOR_PASSWORD || "";
if (production && !password)
  fatal("EDITOR_PASSWORD fehlt. Im Produktionsbetrieb ist eine Anmeldung Pflicht.");
function origins(name) {
  const list = String(env[name] || "")
    .split(/[\s,]+/)
    .filter(Boolean);
  for (const o of list) {
    let parsed;
    try {
      parsed = new URL(o);
    } catch {
      fatal(`${name} enthält keine gültige Adresse: ${o}`);
    }
    if (!/^https?:$/.test(parsed.protocol) || parsed.origin !== o.replace(/\/$/, ""))
      fatal(`${name} darf nur Ursprünge wie https://beispiel.de enthalten (ohne Pfad): ${o}`);
  }
  return list.map((o) => new URL(o).origin);
}
/**
 * Basis-Pfad (BASE_PATH), z. B. /rundgang: Der Dienst läuft unter <Adresse>/rundgang, der Proxy
 * leitet den Pfad unverändert weiter. Leer = Wurzel wie bisher.
 */
function basePathOf(value) {
  const text = String(value || "").trim().replace(/\/+$/, "");
  if (!text) return "";
  if (!/^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/.test(text))
    fatal(`BASE_PATH muss ein Pfad wie /rundgang sein (ohne Leerzeichen und Sonderzeichen): ${value}`);
  if (text.split("/").some((segment) => segment === "." || segment === ".."))
    fatal(`BASE_PATH darf keine Abschnitte „.“ oder „..“ enthalten: ${value}`);
  return text;
}
const BASE = basePathOf(env.BASE_PATH);
const config = {
  trustProxy: env.TRUST_PROXY === "1",
  publicOrigins: origins("PUBLIC_ORIGIN"),
  adminOrigins: origins("ADMIN_ORIGIN"),
  embedOrigins: origins("EMBED_ORIGINS"),
  heliosOrigins: origins("HELIOS_ORIGIN"),
};
try {
  const trusted = proxyList(env.TRUSTED_PROXIES);
  config.proxyTrust = config.trustProxy ? trusted || true : false;
} catch (e) {
  fatal(e.message);
}
let docsUrl = "";
try {
  docsUrl = parseDocsUrl(env.DOCS_URL);
} catch (e) {
  fatal(e.message);
}
const help = await createHelp(path.join(root, "docs"), { docsUrl });
const data = env.DATA_DIR || path.join(root, "data");
await mkdir(data, { recursive: true });
const ai = await createAiService(data, fetch, { secretKey, log: logEvent });
const auth = createAuth({
  password,
  trustProxy: config.trustProxy,
  proxyTrust: config.proxyTrust,
  allowBasic: env.ALLOW_BASIC_AUTH === "1",
  basePath: BASE,
  log: logEvent,
});
let storage;
try {
  storage = await openStorage(data, { log: logEvent });
} catch (e) {
  fatal("Datenstand nicht lesbar, projects.json bleibt unverändert (" + e.message + ")");
}
const { images } = storage;
let settings;
try {
  settings = await createSettings(data, { secretKey, log: logEvent });
} catch (e) {
  fatal(e.message);
}
const inquiryLimits = new Map();
let queue = Promise.resolve();
/** Bestand mit Schlüsseln: Ein neuer Stand gilt erst, wenn er auf der Platte liegt. */
function keeper(name, value) {
  // Letzter Stand auf der Platte; Grundlage für die Rücknahme bei Schreibfehlern.
  let saved = { ...value };
  async function persist() {
    const snapshot = { ...value };
    const serialized = JSON.stringify(snapshot);
    queue = queue
      .catch(() => {})
      .then(async () => {
        await writeAtomic(path.join(data, name), serialized);
        saved = snapshot;
      });
    await queue;
  }
  return async function commit(id, next) {
    value[id] = next;
    try {
      await persist();
    } catch (e) {
      if (value[id] === next) {
        if (Object.hasOwn(saved, id)) value[id] = saved[id];
        else delete value[id];
      }
      throw e;
    }
  };
}
const state = storage.projects;
const enquiries = storage.enquiries;
const commit = keeper("projects.json", state);
const commitEnquiries = keeper("enquiries.json", enquiries);
/** Erlaubte Einbettungs-Domains: aus der Umgebung und aus den Einstellungen. */
const allEmbedOrigins = () => [...new Set([...config.embedOrigins, ...settings.embedOrigins()])];
let distribution;
try {
  distribution = await createDistribution({
    data,
    root,
    images,
    state,
    commit,
    settings,
    publicBase: () => (config.publicOrigins[0] ? config.publicOrigins[0] + BASE : null),
    embedOrigins: allEmbedOrigins,
    log: logEvent,
  });
} catch (e) {
  fatal(e.message);
}
/**
 * Gespeichert werden Bildverweise pfadneutral (/bilder/<sha>.jpg). Der Browser bekommt sie mit
 * Basis-Pfad und sendet sie so zurück; beim Lesen der Anfrage wird er wieder entfernt.
 */
const IMAGE_REF = /^\/bilder\/[0-9a-f]{64}\.(jpg|png|webp)$/;
const withBase = BASE
  ? (key, v) =>
      typeof v !== "string"
        ? v
        : IMAGE_REF.test(v)
          ? BASE + v
          : v.includes('src="/help/bilder/') // Bilder in den Anleitungen (help.mjs)
            ? v.replaceAll('src="/help/bilder/', `src="${BASE}/help/bilder/`)
            : v
  : undefined;
const withoutBase = BASE
  ? (key, v) =>
      typeof v === "string" && v.startsWith(BASE + "/bilder/") && IMAGE_REF.test(v.slice(BASE.length))
        ? v.slice(BASE.length)
        : v
  : undefined;
function send(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value, withBase));
}
// Ein Entwurf enthält keine Bilder mehr; die Luft ist für ältere Clients mit kleinen eingebetteten Bildern.
const DRAFT_LIMIT = 8 * 1024 * 1024;
const AI_LIMIT = 48 * 1024 * 1024;
// Ältere offene Fenster senden noch den ganzen Entwurf mit Bildern. Ihre Leiste zeigt diesen Text.
const DRAFT_TOO_LARGE =
  "Der Entwurf ist zu groß zum Speichern. Wahrscheinlich läuft dieses Fenster noch mit einer älteren Version: Bitte die Seite neu laden. Was seit dem letzten Speichern geändert wurde, fehlt danach.";
async function rawBody(req, limit, tooLarge = "Anfrage zu groß.") {
  let chunks = [],
    size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(Error(tooLarge), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req, limit = 16 * 1024, tooLarge) {
  const bytes = await rawBody(req, limit, tooLarge);
  try {
    return JSON.parse(bytes.toString() || "{}", withoutBase);
  } catch {
    throw Error("Anfrage ist kein gültiges JSON.");
  }
}
// Ausgelieferte Dateien (Allowlist). Öffentlich nur die Besucheransicht,
// Verwaltung zusätzlich Editor und Anmeldung.
const PUBLIC_FILES = new Set([
  "viewer.html",
  "viewer.js",
  "tour-logic.js",
  "pano.js",
  "project-state.js",
  "three.module.js",
  "three.core.js",
  "style.css",
  "icons.js",
]);
const LOGIN_FILES = new Set(["login.html", "login.css", "login.js"]);
const ADMIN_FILES = new Set([
  "index.html",
  "app.js",
  "ai-ui.js",
  "appearance-ui.js",
  "help-ui.js",
  "share-ui.js",
  "targets-ui.js",
  "target-tips.js",
  "operation.js",
  "share-guide.js",
  "qr.js",
  "panorama-import.js",
  "auth.js",
]);
// Schriften und Marke (ab Phase 1): nur flache Dateinamen in diesen Ordnern.
const ASSET_DIRS = new Set(["fonts", "brand"]);
const ASSET_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.(woff2|woff|svg|png)$/i;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};
function staticFile(parts) {
  if (parts[0] === "r") return "viewer.html";
  if (parts.length === 2 && ASSET_DIRS.has(parts[0]) && ASSET_NAME.test(parts[1]))
    return parts[0] + "/" + parts[1];
  if (parts.length === 1) return parts[0];
  if (parts.length === 0) return "index.html";
  return null;
}
const isPublicFile = (f) => PUBLIC_FILES.has(f) || (f && f.includes("/"));
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const BASE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
];
const PERMISSIONS =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
function securityHeaders(res, kind) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", PERMISSIONS);
  if (kind === "public") {
    res.setHeader(
      "Content-Security-Policy",
      [
        ...BASE_CSP,
        "connect-src 'self'",
        "frame-ancestors " + ["'self'", ...allEmbedOrigins()].join(" "),
      ].join("; "),
    );
  } else {
    res.setHeader(
      "Content-Security-Policy",
      [
        ...BASE_CSP,
        "connect-src 'self'",
        "frame-ancestors " +
          (config.heliosOrigins.length ? config.heliosOrigins.join(" ") : "'self'"),
      ].join("; "),
    );
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  }
}
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/**
 * Schreibende Anfragen nur vom eigenen Ursprung: konfigurierte Origins des
 * Ports (ADMIN_ORIGIN/PUBLIC_ORIGIN), sonst Abgleich mit dem Host-Header.
 * Notzugang per SSH-Tunnel (localhost) ist immer erlaubt, wenn er zum Host passt.
 */
function originAllowed(req, mode) {
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true; // kein Browser oder ältere Browser: CSRF-Token entscheidet
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false; // auch "null"
  }
  const allowed =
    mode === "public"
      ? config.publicOrigins
      : mode === "admin"
        ? config.adminOrigins
        : [...config.adminOrigins, ...config.publicOrigins];
  if (allowed.includes(parsed.origin)) return true;
  const hostMatches = parsed.host === req.headers.host;
  if (hostMatches && LOOPBACK.test(parsed.hostname)) return true;
  return !allowed.length && hostMatches;
}
/**
 * Schutz gegen DNS-Rebinding: Ohne Anmeldung (lokale Vorschau) schützt nur die
 * Adresse. Andere Host-Namen als Loopback und die konfigurierten Ursprünge
 * werden abgewiesen. Mit Anmeldung bindet der Browser das Cookie an den Namen.
 */
function hostAllowed(req) {
  if (auth.enabled) return true;
  let hostname;
  try {
    hostname = new URL("http://" + req.headers.host).hostname;
  } catch {
    return false;
  }
  if (LOOPBACK.test(hostname)) return true;
  return [...config.adminOrigins, ...config.publicOrigins].some(
    (o) => new URL(o).hostname === hostname,
  );
}
const publishedRefs = new WeakMap();
/** Bilder eines veröffentlichten Stands; ein neuer Stand ist ein neues Objekt. */
function refsOf(published) {
  if (!publishedRefs.has(published)) publishedRefs.set(published, new Set(imageRefs(published)));
  return publishedRefs.get(published);
}
/** Öffentlich ist nur, was in einem veröffentlichten Stand außerhalb des Papierkorbs vorkommt. */
const isPublicImage = (ref) =>
  Object.values(state).some((p) => p.published && !p.deletedAt && refsOf(p.published).has(ref));
const IMAGE_TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
/** Liefert eine Bilddatei. Der Name ist der Inhalt, das ETag genügt als Versionsmerkmal. */
async function sendImage(req, res, ref, cacheControl) {
  const file = images.fileOf(ref);
  let info;
  try {
    info = await stat(file);
  } catch (e) {
    if (e.code === "ENOENT") return send(res, 404, { error: "Nicht gefunden." });
    throw e;
  }
  const etag = `"${path.basename(ref, path.extname(ref))}"`;
  const headers = { ETag: etag, "Cache-Control": cacheControl };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, {
    ...headers,
    "Content-Type": IMAGE_TYPES[path.extname(ref)],
    "Content-Length": info.size,
  });
  if (req.method === "HEAD") return res.end();
  await pipeline(createReadStream(file), res);
}
/**
 * Adresse (mit Basis-Pfad), unter der Besucher den Dienst erreichen. PUBLIC_ORIGIN ist die Vorgabe, bei
 * mehreren die erste. Ohne Angabe bei einem Port zählt im Browser location.origin (null);
 * bei getrennten Ports raten wir den öffentlichen Port und sagen das (configured: false).
 */
/**
 * Betriebsart: unter Helios (HELIOS_ORIGIN gesetzt), mit mitinstalliertem Webserver (compose.caddy.yaml
 * setzt BUNDLED_WEBSERVER) oder eigenständig ohne eigenen Webserver. Die Oberfläche richtet danach ihre Hinweise aus.
 */
const OPERATION = config.heliosOrigins.length ? "helios" : env.BUNDLED_WEBSERVER === "caddy" ? "webserver" : "standalone";
function distributionInfo(req) {
  const configured = config.publicOrigins[0] ? config.publicOrigins[0] + BASE : null;
  let publicBase = configured;
  if (!publicBase && ports.public) {
    const host = new URL("http://" + req.headers.host).hostname;
    publicBase = `http://${host}:${ports.public}${BASE}`;
  }
  return {
    publicBase,
    operation: OPERATION,
    heliosOrigin: config.heliosOrigins[0] ?? null,
    configured: !!configured,
    separatePorts: !!ports.public,
    targetsAvailable: settings.available,
    embed: { allowedOrigins: settings.embedOrigins(), fixedOrigins: config.embedOrigins },
  };
}
function reply(res, result) {
  for (const [k, v] of Object.entries(result.headers || {})) res.setHeader(k, v);
  send(res, result.status, result.body);
}
function handler(mode) {
  return async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (BASE) {
      if (url.pathname === BASE) {
        res.writeHead(308, { Location: BASE + "/" + url.search, "Cache-Control": "no-store" });
        return res.end();
      }
      if (!url.pathname.startsWith(BASE + "/")) {
        res.setHeader("X-Content-Type-Options", "nosniff");
        return send(res, 404, { error: "Nicht gefunden." });
      }
      // Ab hier arbeiten alle Routen mit dem Pfad ohne Basis-Pfad.
      url.pathname = url.pathname.slice(BASE.length);
    }
    const parts = url.pathname.split("/").filter(Boolean);
    const file = staticFile(parts);
    const publicRoute =
      url.pathname === "/health" ||
      (parts[0] === "api" && parts[1] === "public") ||
      (SAFE_METHODS.has(req.method) && parts[0] === "bilder") ||
      (SAFE_METHODS.has(req.method) && isPublicFile(file));
    securityHeaders(
      res,
      mode === "public" || (mode === "combined" && publicRoute) ? "public" : "admin",
    );
    if (mode === "public" && !publicRoute)
      return send(res, 404, { error: "Nicht gefunden." });
    if (url.pathname !== "/health" && !hostAllowed(req)) {
      logEvent("host_rejected", { ip: clientIp(req, config.proxyTrust), path: url.pathname });
      return send(res, 421, { error: "Unbekannter Hostname." });
    }
    // Exportierte Pakete liegen auf fremden Domains; nur das Anfrageformular darf von dort kommen.
    const enquiryOrigin =
      parts[0] === "api" && parts[1] === "public" && parts[3] === "enquiries" && parts.length === 4
        ? distribution.corsOrigin(req, parts[2])
        : null;
    if (enquiryOrigin) {
      res.setHeader("Access-Control-Allow-Origin", enquiryOrigin);
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        });
        return res.end();
      }
    }
    if (!SAFE_METHODS.has(req.method) && !enquiryOrigin && !originAllowed(req, mode)) {
      logEvent("origin_rejected", { ip: clientIp(req, config.proxyTrust), path: url.pathname });
      return send(res, 403, { error: "Fremder Ursprung nicht erlaubt." });
    }
    if (url.pathname === "/health") return send(res, 200, { status: "ok" });
    if (parts[0] === "bilder" && SAFE_METHODS.has(req.method)) {
      const ref = url.pathname;
      if (!isImageRef(ref)) return send(res, 404, { error: "Nicht gefunden." });
      // no-cache: Zurücknehmen wirkt sofort, unveränderte Bilder kosten nur eine Rückfrage.
      if (isPublicImage(ref)) return await sendImage(req, res, ref, "public, no-cache");
      if (mode === "public") return send(res, 404, { error: "Nicht gefunden." });
      const access = auth.check(req);
      if (!access.ok) return reply(res, access.response);
      return await sendImage(req, res, ref, "private, no-cache");
    }
    if (parts[0] === "api" && parts[1] === "public") {
      const p = Object.values(state).find((p) => p.publicId === parts[2]);
      if (!p?.published || p.deletedAt)
        return send(res, 404, { error: "Rundgang nicht verfügbar." });
      if (req.method === "POST" && parts[3] === "enquiries") {
        if (!p.published.settings?.enquiriesEnabled)
          return send(res, 404, { error: "Anfrageformular nicht verfügbar." });
        const b = await body(req);
        if (b.website) return send(res, 200, { ok: true });
        if (
          typeof b.name !== "string" ||
          b.name.trim().length < 2 ||
          b.name.length > 150 ||
          typeof b.email !== "string" ||
          b.email.length > 254 ||
          !/^\S+@\S+\.\S+$/.test(b.email) ||
          typeof b.message !== "string" ||
          !b.message.trim() ||
          b.message.length > 5000 ||
          b.consent !== true
        )
          throw Error(
            "Bitte Name, gültige E-Mail, Nachricht und Einwilligung angeben.",
          );
        // Das Einlesen dauert: Nur auf dem jetzigen Stand aufbauen, nie auf dem von vorher.
        const live = state[p.id];
        if (!live?.published?.settings?.enquiriesEnabled || live.deletedAt)
          return send(res, 404, { error: "Anfrageformular nicht verfügbar." });
        const key = ipKey(clientIp(req, config.proxyTrust));
        const now = Date.now();
        for (const [k, v] of inquiryLimits)
          if (now - v.start > 3600000) inquiryLimits.delete(k);
        const limit = inquiryLimits.get(key) || { start: now, count: 0 };
        if (limit.count >= 5)
          return send(res, 429, {
            error: "Zu viele Anfragen. Bitte später erneut versuchen.",
          });
        limit.count++;
        inquiryLimits.set(key, limit);
        await commitEnquiries(p.id, [
          ...(enquiries[p.id] || []),
          {
            id: randomUUID(),
            name: b.name.trim(),
            email: b.email.trim(),
            message: b.message.trim(),
            createdAt: new Date().toISOString(),
          },
        ]);
        return send(res, 201, { ok: true });
      }
      if (!SAFE_METHODS.has(req.method))
        return send(res, 405, { error: "Methode nicht erlaubt." });
      // Vorschaubild für Tippen-zum-Starten. Unter /bilder/ bleiben Vorschaubilder privat.
      if (parts[3] === "poster") {
        if (!p.published.poster) return send(res, 404, { error: "Kein Vorschaubild." });
        return await sendImage(req, res, p.published.poster, "public, no-cache");
      }
      return send(res, 200, p.published);
    }
    if (url.pathname === "/api/login") {
      if (req.method !== "POST")
        return send(res, 405, { error: "Methode nicht erlaubt." });
      return reply(res, auth.login(req, await body(req, 4096)));
    }
    if (url.pathname === "/api/logout") {
      if (req.method !== "POST")
        return send(res, 405, { error: "Methode nicht erlaubt." });
      return reply(res, auth.logout(req));
    }
    if (url.pathname === "/api/session")
      return send(res, 200, auth.info(req));
    if (parts[0] === "login" && parts.length === 1 && SAFE_METHODS.has(req.method)) {
      if (auth.info(req).authenticated) {
        res.writeHead(303, { Location: BASE + "/", "Cache-Control": "no-store" });
        return res.end();
      }
      return await sendFile(res, "login.html");
    }
    if (LOGIN_FILES.has(file) && file !== "login.html" && SAFE_METHODS.has(req.method))
      return await sendFile(res, file);
    if (!publicRoute) {
      const access = auth.check(req);
      if (!access.ok) {
        if (url.pathname === "/" && SAFE_METHODS.has(req.method)) {
          // Deep-Links (z. B. /?objectId=… aus Helios) nach der Anmeldung fortsetzen
          // „weiter“ bleibt ohne Basis-Pfad; die Anmeldeseite setzt ihn davor.
          const next = url.search ? "?weiter=" + encodeURIComponent("/" + url.search) : "";
          res.writeHead(303, { Location: BASE + "/login" + next, "Cache-Control": "no-store" });
          return res.end();
        }
        return reply(res, access.response);
      }
      if (!SAFE_METHODS.has(req.method) && !auth.csrfOk(req, access)) {
        logEvent("csrf_rejected", { ip: clientIp(req, config.proxyTrust), path: url.pathname });
        return send(res, 403, {
          error: "Sicherheitsprüfung fehlgeschlagen. Bitte die Seite neu laden.",
        });
      }
    }
    if (url.pathname === "/api/ai/settings") {
      if (req.method === "GET") return send(res, 200, await ai.settings());
      if (req.method === "PUT")
        return send(res, 200, await ai.save(await body(req)));
      return send(res, 405, { error: "Methode nicht erlaubt." });
    }
    if (
      parts[0] === "api" &&
      (await distribution.settingsRoute(req, res, url, parts, { send, readBody: (r) => body(r), info: distributionInfo }))
    )
      return;
    if (url.pathname === "/api/ai/check") {
      if (req.method !== "POST")
        return send(res, 405, { error: "Methode nicht erlaubt." });
      return send(res, 200, await ai.check(await body(req)));
    }
    if (parts[0] === "api" && parts[1] === "help") {
      if (!SAFE_METHODS.has(req.method))
        return send(res, 405, { error: "Methode nicht erlaubt." });
      if (parts.length === 2) return send(res, 200, help.list());
      const page = parts.length === 3 ? help.page(parts[2]) : null;
      return page ? send(res, 200, page) : send(res, 404, { error: "Anleitung nicht gefunden." });
    }
    if (parts[0] === "help" && parts[1] === "bilder") {
      if (!SAFE_METHODS.has(req.method))
        return send(res, 405, { error: "Methode nicht erlaubt." });
      const image = await help.image(parts.slice(2));
      if (!image) return send(res, 404, { error: "Nicht gefunden." });
      res.writeHead(200, { "Content-Type": image.type, "Cache-Control": "private, max-age=300" });
      return res.end(image.content);
    }
    if (parts[0] === "api" && parts[1] === "projects") {
      const id = parts[2];
      if (id && !Object.hasOwn(state, id))
        return send(res, 404, { error: "Projekt fehlt." });
      if (id && req.method === "DELETE" && !parts[3]) {
        const options = await body(req);
        const deletedAt = state[id].deletedAt || new Date().toISOString();
        await commit(id, { ...state[id], deletedAt, updatedAt: deletedAt });
        logEvent("tour_deleted", { project: id, ip: clientIp(req, config.proxyTrust) });
        // Die Kopie auf dem Webserver bleibt, außer der Dialog sagt ausdrücklich etwas anderes.
        const job = distribution.afterUnpublish(id, options.removeFromTarget === true);
        return send(res, 200, { ok: true, job });
      }
      if (id && req.method === "POST" && parts[3] === "restore") {
        if (!state[id].deletedAt) return send(res, 409, { error: "Rundgang ist nicht im Papierkorb." });
        const { deletedAt, published, ...restored } = state[id];
        await commit(id, { ...restored, updatedAt: new Date().toISOString() });
        logEvent("tour_restored", { project: id, ip: clientIp(req, config.proxyTrust) });
        return send(res, 200, { ok: true });
      }
      if (id && req.method === "GET" && parts[3] === "preview") {
        const first = state[id].scenes?.find((s) => s.image);
        const ref = first?.thumb || first?.image;
        if (!ref) return send(res, 404, { error: "Kein Vorschaubild." });
        return await sendImage(req, res, ref, "private, max-age=300");
      }
      if (
        id &&
        (await distribution.projectRoute(req, res, url, id, parts, {
          send,
          readBody: (r) => body(r),
          ip: clientIp(req, config.proxyTrust),
        }))
      )
        return;
      if (id && state[id].deletedAt) return send(res, 404, { error: "Rundgang liegt im Papierkorb." });
      if (req.method === "POST" && parts[3] === "ai" && parts[4] === "suggest") {
        // Bricht der Browser ab, endet auch die Anfrage an den Anbieter.
        const cancel = new AbortController();
        res.once("close", () => {
          if (!res.writableEnded) cancel.abort();
        });
        const input = await body(req, AI_LIMIT);
        // Das Einlesen dauert: inzwischen kann der Rundgang gelöscht worden sein.
        if (!state[id] || state[id].deletedAt)
          return send(res, 404, { error: "Rundgang liegt im Papierkorb." });
        return send(res, 200, await ai.suggest(state[id], input, { signal: cancel.signal }));
      }
      if (req.method === "POST" && parts[3] === "images" && !parts[4]) {
        const bytes = await rawBody(req, MAX_IMAGE_BYTES);
        return send(res, 201, {
          image: await images.put(bytes, String(req.headers["content-type"]).split(";")[0].trim()),
        });
      }
      if (req.method === "GET")
        return send(
          res,
          200,
          id
            ? { ...state[id], enquiries: enquiries[id] }
            : Object.values(state)
                .filter(p => Boolean(p.deletedAt) === (url.searchParams.get("trash") === "1"))
                .filter(
                  (p) =>
                    (!url.searchParams.get("unitId") ||
                      p.unitId === url.searchParams.get("unitId")) &&
                    (!url.searchParams.get("objectId") ||
                      p.objectId === url.searchParams.get("objectId")),
                )
                .map((p) => ({
                  id: p.id,
                  title: p.title,
                  updatedAt: p.updatedAt,
                  publicId: p.publicId,
                  published: !!p.published,
                  objectId: p.objectId,
                  unitId: p.unitId,
                  // Für die Übersicht (Phase 1): Status und Kurzangaben ohne Bilddaten.
                  publishedAt: p.published?.publishedAt,
                  draftChanged: draftChanged(p),
                  deletedAt: p.deletedAt,
                  sceneCount: p.scenes?.length || 0,
                  roomCount: p.rooms?.length || 0,
                  hasFloorplan: !!p.floors?.some((f) => f.image),
                  hasPreview: !!p.scenes?.some((s) => s.image),
                  copy: distribution.copyOf(p.id),
                })),
        );
      if (req.method === "POST" && !id) {
        const context = await body(req);
        if (
          [context.objectId, context.unitId].some(
            (v) => v !== undefined && (typeof v !== "string" || v.length > 100),
          )
        )
          throw Error("Ungültige Helios-Zuordnung.");
        const p = {
          id: randomUUID(),
          publicId: randomUUID(),
          title: "Neuer Rundgang",
          objectId: context.objectId || "",
          unitId: context.unitId || "",
          scenes: [],
          settings: {
            showDetails: false,
            showAddress: false,
            showFloorplan: true,
          },
          updatedAt: new Date().toISOString(),
        };
        await commit(p.id, p);
        return send(res, 201, p);
      }
      if (!state[id]) return send(res, 404, { error: "Projekt fehlt." });
      if (req.method === "PUT") {
        const input = await images.internalize(validate(migrateFloorplan(await body(req, DRAFT_LIMIT, DRAFT_TOO_LARGE))));
        for (const ref of new Set(imageRefs(input)))
          if (!(await images.has(ref))) throw Error("Ein Bild fehlt auf dem Server. Bitte erneut hochladen.");
        // Das Einlesen dauert: inzwischen kann der Rundgang gelöscht worden sein.
        const old = state[id];
        if (!old || old.deletedAt)
          return send(res, 404, { error: "Rundgang liegt im Papierkorb." });
        const next = {
          ...draftFields(input),
          id,
          publicId: old.publicId,
          published: old.published,
          // Das Ergebnis des letzten Uploads schreibt nur der Server.
          ...(input.distribution || old.distribution
            ? { distribution: { ...(input.distribution ?? old.distribution), lastUpload: old.distribution?.lastUpload } }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        await commit(id, next);
        return send(res, 200, next);
      }
      if (req.method === "POST" && parts[3] === "publish") {
        const options = await body(req);
        const p = validate(state[id]);
        if (!p.scenes.length || p.scenes.some((s) => !s.image))
          throw Error("Jeder Raum benötigt ein Panorama.");
        const poster = p.scenes[0].thumb;
        await commit(id, {
          ...p,
          published: {
            ...publicSnapshot(p),
            ...(isImageRef(poster) ? { poster } : {}),
            publishedAt: new Date().toISOString(),
          },
        });
        logEvent("tour_published", { project: id, publicId: p.publicId, ip: clientIp(req, config.proxyTrust) });
        const job = distribution.afterPublish(id, typeof options.upload === "boolean" ? options.upload : undefined);
        return send(res, 200, { url: BASE + "/r/" + p.publicId, job });
      }
      if (req.method === "POST" && parts[3] === "unpublish") {
        const options = await body(req);
        const wasPublished = !!state[id].published;
        const { published, ...draft } = state[id];
        await commit(id, draft);
        if (wasPublished)
          logEvent("tour_unpublished", { project: id, ip: clientIp(req, config.proxyTrust) });
        const job = distribution.afterUnpublish(id, options.removeFromTarget === true);
        return send(res, 200, { ok: true, job });
      }
    }
    if (!SAFE_METHODS.has(req.method))
      return send(res, 405, { error: "Methode nicht erlaubt." });
    const allowed =
      mode === "public" ? isPublicFile(file) : isPublicFile(file) || ADMIN_FILES.has(file);
    if (!allowed) return send(res, 404, { error: "Nicht gefunden." });
    return await sendFile(res, file);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (e.code === "ENOENT" && e.helios404)
      return send(res, 404, { error: "Nicht gefunden." });
    // Systemfehler enthalten Pfade: nur ins Protokoll, nicht an den Browser.
    if (e.syscall || e.errno) {
      logEvent("error", { code: e.code, path: req.url?.split("?")[0] });
      return send(res, 500, { error: "Interner Fehler. Bitte später erneut versuchen." });
    }
    send(res, e.status || 400, { error: e.message });
  }
  };
}
/** HTML und CSS verweisen mit /…: unter einem Basis-Pfad kommt er davor, im HTML als meta für die Skripte. */
function prefixed(text, file) {
  if (file.endsWith(".css")) return text.replaceAll('url("/', `url("${BASE}/`);
  return text
    .replace(/\b(href|src|srcset)="\//g, `$1="${BASE}/`)
    .replace("<head>", `<head>\n<meta name="base-path" content="${BASE}">`);
}
async function sendFile(res, file) {
  let content;
  try {
    content = await readFile(path.join(root, "public", file));
  } catch (e) {
    if (e.code === "ENOENT") e.helios404 = true;
    throw e;
  }
  if (BASE && /\.(html|css)$/.test(file)) content = prefixed(content.toString(), file);
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
    "Cache-Control": file.endsWith(".html") ? "no-store" : "no-cache",
  });
  res.end(content);
}
function listen(mode, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler(mode));
    server.once("error", reject);
    server.listen(port, env.HOST || "127.0.0.1", () => resolve(server));
  });
}
const listeners = [];
try {
  if (env.ADMIN_PORT) {
    const publicPort = Number(env.PUBLIC_PORT || env.PORT || 3010);
    const adminPort = Number(env.ADMIN_PORT);
    if (publicPort === adminPort && adminPort !== 0)
      fatal("PUBLIC_PORT und ADMIN_PORT müssen verschieden sein.");
    listeners.push(["public", await listen("public", publicPort)]);
    listeners.push(["admin", await listen("admin", adminPort)]);
  } else {
    listeners.push(["combined", await listen("combined", Number(env.PORT || 3010))]);
  }
} catch (e) {
  fatal("Port nicht verfügbar (" + e.message + ")");
}
const ports = Object.fromEntries(listeners.map(([m, s]) => [m, s.address().port]));
logEvent("start", {
  ports,
  basePath: BASE || "/",
  auth: auth.enabled ? (env.ALLOW_BASIC_AUTH === "1" ? "session+basic" : "session") : "aus",
  encryption: secretKey ? "SECRET_KEY" : "Masterdatei (nur Entwicklung)",
  message:
    "Helios Rundgänge: " +
    listeners.map(([m, s]) => m + " http://localhost:" + s.address().port).join(", "),
});
auditImages(images, state).then(
  ({ orphans, orphanBytes, missing }) => {
    // Nur melden: Rückgängig und offene Editoren können Bilder ohne Verweis noch brauchen.
    if (orphans) logEvent("images_unreferenced", { count: orphans, bytes: orphanBytes });
    if (missing) logEvent("warning", { message: missing + " verwiesene Bilddateien fehlen." });
  },
  (e) => logEvent("error", { code: e.code, path: "images" }),
);
if (production && password.length < 16)
  logEvent("warning", { message: "EDITOR_PASSWORD ist kürzer als 16 Zeichen." });
// Sauber beenden (docker stop sendet SIGTERM an PID 1): laufende Speicherung abwarten.
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, async () => {
    for (const [, s] of listeners) s.close();
    await queue.catch(() => {});
    process.exit(0);
  });
