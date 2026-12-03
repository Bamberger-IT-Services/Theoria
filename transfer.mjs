// Verbindungen zu Veröffentlichungszielen: S3 und WebDAV über fetch, FTPS über node:tls,
// SFTP über ssh2. Alle bieten dieselben Aufrufe: mkdirp, put, del, rmdir, close.
// Regeln für alle: Pfade nur innerhalb des Zielordners (safeRelative), Zeitlimits an
// jeder Stelle, keine Weiterleitungen, Zertifikate und Hostschlüssel werden geprüft.
import { createHash, createHmac } from "node:crypto";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { checkedLookup, forbiddenHost, guardedFetch, LINK_LOCAL_MESSAGE, resolveChecked } from "./netguard.mjs";

const CONNECT_MS = 15000;
const COMMAND_MS = 30000;
const FILE_MS = 300000;

/** Bezeichner einer Datei relativ zum Zielordner. Lässt nichts durch, was aus dem Ordner führt. */
export function safeRelative(rel) {
  const segments = String(rel).split("/");
  if (!segments.every((s) => /^[\w.-]+$/.test(s) && s !== "." && s !== ".."))
    throw Error("Ungültiger Pfad im Zielordner.");
  return segments.join("/");
}
/** Zielordner: absolut, normalisiert, ohne „..“ und Steuerzeichen. */
export function normalizeDir(dir) {
  const text = String(dir ?? "").trim();
  if (!text.startsWith("/") || text.length > 500) throw Error("Der Zielordner muss ein absoluter Pfad sein.");
  if (/[\x00-\x1f\x7f\\]/.test(text) || text.split("/").includes(".."))
    throw Error("Der Zielordner darf weder „..“ noch Steuerzeichen enthalten.");
  return path.posix.normalize(text).replace(/(.)\/+$/, "$1");
}
const join = (base, rel) => (base === "/" ? "/" + rel : base + "/" + rel);

function timed(promise, ms, message, onTimeout) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        reject(Error(message));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/* ── HTTP-Ziele ─────────────────────────────────────────────────────────────── */

const REDIRECT = "Das Ziel leitet weiter. Weiterleitungen werden nicht verfolgt, bitte die Adresse prüfen.";
async function request(fetcher, url, init, label, { keepBody = false } = {}) {
  let response;
  try {
    response = await fetcher(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(FILE_MS) });
  } catch (e) {
    if (e.name === "TimeoutError") throw Error(label + ": Zeitlimit überschritten.");
    if (e.code === "LINK_LOCAL") throw Error(label + ": " + LINK_LOCAL_MESSAGE);
    throw Error(label + ": Ziel nicht erreichbar (" + (e.cause?.code || e.code || e.message) + ").");
  }
  if (!keepBody) await response.body?.cancel().catch(() => {});
  if (response.status >= 300 && response.status < 400) throw Error(REDIRECT);
  return response;
}
function denied(label, status) {
  if (status === 401 || status === 403) return Error(label + ": Anmeldung abgelehnt oder keine Schreibrechte (" + status + ").");
  return Error(label + ": Das Ziel antwortet mit Status " + status + ".");
}
const encodeSegment = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encodePath = (p) => p.split("/").map(encodeSegment).join("/");

const hmac = (key, text) => createHmac("sha256", key).update(text).digest();
const hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
/**
 * AWS Signature Version 4 für S3. headers enthält alles, was signiert wird, Namen klein
 * geschrieben, auch host, x-amz-date und x-amz-content-sha256. Liefert den Authorization-Wert.
 */
export function signS3({ method, pathname, query = "", headers, accessKey, secretKey, region }) {
  const date = headers["x-amz-date"];
  const names = Object.keys(headers).sort();
  const canonical = [
    method,
    pathname,
    query,
    ...names.map((n) => `${n}:${String(headers[n]).trim()}`),
    "",
    names.join(";"),
    headers["x-amz-content-sha256"],
  ].join("\n");
  const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", date, scope, hex(canonical)].join("\n");
  const signingKey = [date.slice(0, 8), region, "s3", "aws4_request"].reduce(hmac, "AWS4" + secretKey);
  const signature = hmac(signingKey, toSign).toString("hex");
  return `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
}

/** Bucket und Präfix aus „bucket/ordner/unterordner“. */
export function parseBucket(dir) {
  const [bucket, ...prefix] = String(dir).split("/").filter(Boolean);
  return { bucket, prefix: prefix.join("/") };
}
function s3Client(target, secret, fetcher) {
  const endpoint = new URL(target.host),
    { bucket, prefix } = parseBucket(target.dir);
  const base = endpoint.pathname.replace(/\/+$/, "");
  async function call(method, rel, body, contentType, { query = "", keepBody = false } = {}) {
    const key = [prefix, rel].filter(Boolean).join("/");
    const pathname = `${base}/${encodeSegment(bucket)}` + (rel === null ? "" : "/" + encodePath(key));
    const payload = body ?? Buffer.alloc(0);
    const signed = {
      host: endpoint.host,
      "x-amz-content-sha256": hex(payload),
      "x-amz-date": new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""),
    };
    const authorization = signS3({ method, pathname, query, headers: signed, accessKey: target.user, secretKey: secret, region: target.region || "us-east-1" });
    const { host, ...headers } = signed;
    return request(fetcher, endpoint.origin + pathname + (query ? "?" + query : ""), {
      method,
      headers: { ...headers, Authorization: authorization, ...(contentType ? { "Content-Type": contentType } : {}) },
      body: body ?? undefined,
    }, "S3", { keepBody });
  }
  return {
    /**
     * Gibt es unter dem Ordner schon Objekte? Ein Schlüssel ohne Listenrecht kann das nicht
     * sicher sagen: Dann zählt die Startseite, und im Zweifel gilt der Ordner als belegt.
     */
    async exists(rel) {
      const prefixKey = [prefix, rel].filter(Boolean).join("/") + "/";
      const list = await call("GET", null, null, null, { query: "list-type=2&max-keys=1&prefix=" + encodeSegment(prefixKey), keepBody: true });
      if (list.ok) return /<Contents>/.test(await list.text());
      await list.body?.cancel().catch(() => {});
      if (list.status !== 403) throw denied("S3", list.status);
      const head = await call("HEAD", rel + "/index.html");
      return head.status !== 404;
    },
    mkdirp: async () => {},
    async put(rel, data, type) {
      const r = await call("PUT", rel, data, type);
      if (!r.ok) throw denied("S3", r.status);
    },
    async del(rel) {
      const r = await call("DELETE", rel);
      if (!r.ok && r.status !== 404) throw denied("S3", r.status);
    },
    rmdir: async () => {}, // Objektspeicher kennen keine Ordner
    close: async () => {},
  };
}

function webdavClient(target, secret, fetcher) {
  const base = target.host.replace(/\/+$/, "");
  const authorization = "Basic " + Buffer.from(`${target.user}:${secret}`).toString("base64");
  const call = (method, rel, init = {}) =>
    request(fetcher, `${base}/${encodePath(rel)}`, { ...init, method, headers: { Authorization: authorization, ...init.headers } }, "WebDAV");
  const made = new Set();
  return {
    async exists(rel) {
      const r = await call("PROPFIND", rel, { headers: { Depth: "0" } });
      if (r.status === 404) return false;
      if (!r.ok) throw denied("WebDAV", r.status);
      return true;
    },
    async mkdirp(rel) {
      const parts = rel ? rel.split("/") : [];
      for (let i = 1; i <= parts.length; i++) {
        const dir = parts.slice(0, i).join("/");
        if (made.has(dir)) continue;
        const r = await call("MKCOL", dir);
        // 405: Der Ordner ist schon da.
        if (!r.ok && r.status !== 405) throw denied("WebDAV", r.status);
        made.add(dir);
      }
    },
    async put(rel, data, type) {
      const r = await call("PUT", rel, { body: data, headers: { "Content-Type": type } });
      if (!r.ok) throw denied("WebDAV", r.status);
    },
    async del(rel) {
      const r = await call("DELETE", rel);
      if (!r.ok && r.status !== 404) throw denied("WebDAV", r.status);
    },
    // DELETE auf einen Ordner löscht ihn samt Inhalt. Fremde Dateien sollen das überleben.
    rmdir: async () => {},
    close: async () => {},
  };
}

/* ── FTPS ───────────────────────────────────────────────────────────────────── */

function certificateError(e) {
  const known = ["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"];
  if (known.includes(e.code)) return Error("FTPS: Das Zertifikat des Servers ist nicht vertrauenswürdig (" + e.code + "). Die Verbindung wurde abgebrochen.");
  return e;
}
/** Antworten eines FTP-Steuerkanals; mehrzeilige Antworten enden mit „NNN Text“. */
function replyReader() {
  const replies = [],
    waiting = [];
  let buffer = "",
    open = null,
    failure = null;
  const deliver = (reply) => (waiting.length ? waiting.shift().resolve(reply) : replies.push(reply));
  return {
    feed(chunk) {
      buffer += chunk.toString("utf8");
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i).replace(/\r$/, "");
        buffer = buffer.slice(i + 1);
        const m = /^(\d{3})([ -])/.exec(line);
        if (open) {
          open.text += "\n" + line;
          if (m && m[1] === open.code && m[2] === " ") {
            deliver(open);
            open = null;
          }
        } else if (m?.[2] === "-") open = { code: m[1], text: line };
        else if (m) deliver({ code: m[1], text: line });
      }
    },
    fail(error) {
      failure = error;
      for (const w of waiting.splice(0)) w.reject(error);
    },
    next(ms = COMMAND_MS) {
      if (replies.length) return Promise.resolve(replies.shift());
      if (failure) return Promise.reject(failure);
      return timed(new Promise((resolve, reject) => waiting.push({ resolve, reject })), ms, "FTPS: Zeitlimit überschritten.");
    },
  };
}
function connected(socket, event) {
  return new Promise((resolve, reject) => {
    socket.once(event, resolve);
    socket.once("error", reject);
  });
}
async function ftpsClient(target, secret, { lookup } = {}) {
  const host = target.host,
    base = target.dir;
  if (forbiddenHost(host)) throw Error("FTPS: " + LINK_LOCAL_MESSAGE);
  const options = { servername: net.isIP(host) ? undefined : host, host, rejectUnauthorized: true, minVersion: "TLSv1.2" };
  const raw = net.connect({ host, port: target.port, lookup: checkedLookup(lookup) });
  raw.on("error", () => {});
  const reader = replyReader();
  const bind = (socket) => {
    socket.on("data", reader.feed);
    socket.on("error", (e) => reader.fail(certificateError(e)));
    socket.on("close", () => reader.fail(Error("FTPS: Der Server hat die Verbindung geschlossen.")));
  };
  await timed(connected(raw, "connect"), CONNECT_MS, "FTPS: Server nicht erreichbar (Zeitlimit).", () => raw.destroy()).catch((e) => {
    raw.destroy();
    if (e.code === "LINK_LOCAL") throw Error("FTPS: " + LINK_LOCAL_MESSAGE);
    throw e.code ? Error("FTPS: Server nicht erreichbar (" + e.code + ").") : e;
  });
  raw.on("data", reader.feed);
  // Daten gehen an die Adresse des Steuerkanals, nicht an eine neue Auflösung des Namens.
  const address = raw.remoteAddress;
  const expect = async (reply, codes, what) => {
    if (!codes.includes(reply.code)) throw Error(`FTPS: ${what} abgelehnt (${reply.code}).`);
    return reply;
  };
  await expect(await reader.next(CONNECT_MS), ["220"], "Begrüßung");
  raw.write("AUTH TLS\r\n");
  await expect(await reader.next(), ["234"], "Verschlüsselung (AUTH TLS)");
  raw.removeListener("data", reader.feed);
  const control = tls.connect({ ...options, socket: raw });
  bind(control);
  await timed(connected(control, "secureConnect"), CONNECT_MS, "FTPS: TLS-Aufbau dauert zu lange.", () => control.destroy()).catch((e) => {
    control.destroy();
    throw certificateError(e);
  });
  const send = (command) => {
    if (/[\r\n]/.test(command)) throw Error("FTPS: Ungültiges Zeichen im Befehl.");
    control.write(command + "\r\n");
    return reader.next();
  };
  try {
    const user = await send("USER " + target.user);
    if (user.code === "331") await expect(await send("PASS " + secret), ["230"], "Anmeldung");
    else await expect(user, ["230"], "Anmeldung");
    await expect(await send("PBSZ 0"), ["200"], "PBSZ");
    await expect(await send("PROT P"), ["200"], "Verschlüsselter Datenkanal (PROT P)");
    await expect(await send("TYPE I"), ["200"], "Binärmodus");
  } catch (e) {
    control.destroy();
    throw e;
  }
  /** Port für den Datenkanal. Die Adresse aus PASV zählt nicht: Daten gehen nur zum selben Host. */
  async function dataPort() {
    const epsv = await send("EPSV");
    const extended = /\(\|\|\|(\d+)\|\)/.exec(epsv.text);
    if (epsv.code === "229" && extended) return Number(extended[1]);
    const pasv = await send("PASV");
    const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(pasv.text);
    if (pasv.code !== "227" || !m) throw Error("FTPS: Der Server bietet keinen passiven Datenkanal.");
    return Number(m[5]) * 256 + Number(m[6]);
  }
  async function store(remote, data) {
    const port = await dataPort();
    const tcp = net.connect({ host: address, port });
    tcp.on("error", () => {});
    await timed(connected(tcp, "connect"), CONNECT_MS, "FTPS: Datenkanal nicht erreichbar.", () => tcp.destroy());
    // Manche Server beginnen TLS erst nach STOR: erst den Befehl senden, dann warten.
    // Die Sitzung des Steuerkanals wiederverwenden: Viele Server verlangen das.
    const channel = tls.connect({ ...options, socket: tcp, session: control.getSession() });
    const secured = connected(channel, "secureConnect");
    secured.catch(() => {});
    try {
      const started = await send("STOR " + remote);
      if (!["125", "150"].includes(started.code)) throw Error(`FTPS: Datei abgelehnt (${started.code}). Keine Schreibrechte?`);
      await timed(secured, CONNECT_MS, "FTPS: TLS im Datenkanal dauert zu lange.");
      await timed(new Promise((resolve, reject) => {
        channel.once("error", reject);
        channel.end(data, resolve);
      }), FILE_MS, "FTPS: Zeitlimit beim Übertragen.");
      await expect(await reader.next(FILE_MS), ["226", "250"], "Übertragung");
    } catch (e) {
      throw certificateError(e);
    } finally {
      channel.destroy();
    }
  }
  const made = new Set();
  return {
    async exists(rel) {
      const r = await send("CWD " + join(base, rel));
      if (r.code === "250") return true;
      if (r.code === "550") return false;
      throw Error(`FTPS: Ordner nicht prüfbar (${r.code}).`);
    },
    async mkdirp(rel) {
      const parts = [...base.split("/").filter(Boolean), ...(rel ? rel.split("/") : [])];
      for (let i = 1; i <= parts.length; i++) {
        const dir = "/" + parts.slice(0, i).join("/");
        if (made.has(dir)) continue;
        const r = await send("MKD " + dir);
        // 550/521: Der Ordner ist in aller Regel schon da; sonst scheitert STOR mit klarer Meldung.
        if (!["257", "550", "521"].includes(r.code)) throw Error(`FTPS: Ordner nicht anlegbar (${r.code}).`);
        made.add(dir);
      }
    },
    put: (rel, data) => store(join(base, rel), data),
    async del(rel) {
      const remote = join(base, rel);
      const r = await send("DELE " + remote);
      if (r.code === "250") return;
      if (r.code !== "550") throw Error(`FTPS: Datei nicht löschbar (${r.code}).`);
      // 550 heißt „fehlt“ oder „verboten“. Nur wenn die Datei wirklich weg ist, zählt es.
      for (const command of ["SIZE", "MDTM"]) {
        const check = await send(`${command} ${remote}`);
        if (check.code === "213") throw Error("FTPS: Datei nicht löschbar (550). Rechte im Zielordner prüfen.");
        if (check.code === "550") return;
      }
      throw Error("FTPS: Löschen ließ sich nicht prüfen. Der Server kennt weder SIZE noch MDTM.");
    },
    async rmdir(rel) {
      await send("RMD " + join(base, rel));
    },
    async close() {
      await timed(send("QUIT"), 3000, "").catch(() => {});
      control.destroy();
    },
  };
}

/* ── SFTP ───────────────────────────────────────────────────────────────────── */

export const fingerprintOf = (hostKey) =>
  "SHA256:" + createHash("sha256").update(hostKey).digest("base64").replace(/=+$/, "");

/** Der Hostschlüssel ist unbekannt oder hat sich geändert: Nichts wird angemeldet oder übertragen. */
export class HostKeyError extends Error {
  constructor(kind, fingerprint) {
    super(
      kind === "changed"
        ? "Der Fingerabdruck des Servers hat sich geändert. Der Upload bleibt gesperrt, bis ein Administrator das prüft."
        : "Der Fingerabdruck des Servers ist noch nicht bestätigt.",
    );
    this.kind = kind;
    this.fingerprint = fingerprint;
  }
}

async function loadSsh2() {
  try {
    return (await import("ssh2")).default;
  } catch {
    throw Error("SFTP ist nicht verfügbar: Das Paket ssh2 fehlt. Bitte „npm ci“ ausführen oder das Image neu bauen.");
  }
}
async function sftpClient(target, secret, { lookup } = {}) {
  const { Client } = await loadSsh2();
  // ssh2 kennt kein lookup: Verbunden wird direkt mit der geprüften Adresse.
  let checked;
  try {
    [checked] = await resolveChecked(target.host, lookup ? { lookup } : undefined);
  } catch (e) {
    if (e.code === "LINK_LOCAL") throw Error("SFTP: " + LINK_LOCAL_MESSAGE);
    throw Error("SFTP: Server nicht erreichbar (" + (e.code || e.message) + ").");
  }
  const client = new Client(),
    base = target.dir;
  let hostKeyProblem = null;
  const session = new Promise((resolve, reject) => {
    client.once("ready", () => client.sftp((e, sftp) => (e ? reject(e) : resolve(sftp))));
    client.once("error", reject);
    client.once("close", () => reject(Error("SFTP: Der Server hat die Verbindung geschlossen.")));
  });
  client.connect({
    host: checked.address,
    port: target.port,
    username: target.user,
    readyTimeout: CONNECT_MS,
    tryKeyboard: false,
    ...(target.auth === "password" ? { password: secret } : { privateKey: secret }),
    hostVerifier(hostKey) {
      const seen = fingerprintOf(hostKey);
      if (seen === target.hostKeyFingerprint) return true;
      hostKeyProblem = new HostKeyError(target.hostKeyFingerprint ? "changed" : "unknown", seen);
      return false;
    },
  });
  let sftp;
  try {
    sftp = await timed(session, CONNECT_MS + 2000, "SFTP: Server nicht erreichbar (Zeitlimit).");
  } catch (e) {
    client.destroy();
    if (hostKeyProblem) throw hostKeyProblem;
    if (e.level === "client-authentication") throw Error("SFTP: Anmeldung abgelehnt. Benutzer, Passwort oder hinterlegten Schlüssel prüfen.");
    if (e.code) throw Error("SFTP: Server nicht erreichbar (" + e.code + ").");
    throw e;
  }
  client.on("error", () => {});
  const call = (method, ms, ...args) =>
    timed(
      new Promise((resolve, reject) => sftp[method](...args, (e, value) => (e ? reject(e) : resolve(value)))),
      ms,
      "SFTP: Zeitlimit überschritten.",
      () => client.destroy(),
    );
  const made = new Set();
  const NO_SUCH_FILE = 2;
  return {
    exists: (rel) =>
      call("stat", COMMAND_MS, join(base, rel)).then(
        () => true,
        (e) => {
          if (e.code === NO_SUCH_FILE) return false;
          throw Error("SFTP: Ordner nicht prüfbar (" + e.message + ").");
        },
      ),
    async mkdirp(rel) {
      const parts = [...base.split("/").filter(Boolean), ...(rel ? rel.split("/") : [])];
      for (let i = 1; i <= parts.length; i++) {
        const dir = "/" + parts.slice(0, i).join("/");
        if (made.has(dir)) continue;
        await call("mkdir", COMMAND_MS, dir).catch(async (e) => {
          // Vorhandene Ordner melden je nach Server verschiedene Fehler, stat klärt es.
          await call("stat", COMMAND_MS, dir).catch(() => {
            throw Error("SFTP: Ordner nicht anlegbar. Rechte im Zielordner prüfen (" + e.message + ").");
          });
        });
        made.add(dir);
      }
    },
    put: (rel, data) =>
      call("writeFile", FILE_MS, join(base, rel), data).catch((e) => {
        throw Error("SFTP: Datei nicht schreibbar (" + e.message + ").");
      }),
    del: (rel) =>
      call("unlink", COMMAND_MS, join(base, rel)).catch((e) => {
        if (e.code !== NO_SUCH_FILE) throw Error("SFTP: Datei nicht löschbar (" + e.message + ").");
      }),
    rmdir: (rel) => call("rmdir", COMMAND_MS, join(base, rel)).catch(() => {}),
    close: async () => client.end(),
  };
}

/**
 * Öffnet ein Ziel. Jeder Pfad läuft durch safeRelative, bevor ein Adapter ihn sieht.
 * secret: Passwort, S3-Schlüssel oder privater SSH-Schlüssel.
 */
export async function connectTarget(target, secret, { fetcher, lookup } = {}) {
  fetcher ??= (url, init) => guardedFetch(url, init, { lookup });
  const client =
    target.type === "S3"
      ? s3Client(target, secret, fetcher)
      : target.type === "WebDAV"
        ? webdavClient(target, secret, fetcher)
        : target.type === "FTPS"
          ? await ftpsClient(target, secret, { lookup })
          : await sftpClient(target, secret, { lookup });
  return {
    exists: (rel) => client.exists(safeRelative(rel)),
    mkdirp: (rel) => client.mkdirp(rel ? safeRelative(rel) : ""),
    put: (rel, data, type) => client.put(safeRelative(rel), data, type),
    del: (rel) => client.del(safeRelative(rel)),
    rmdir: (rel) => client.rmdir(safeRelative(rel)),
    close: () => client.close(),
  };
}
