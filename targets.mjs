// Anwendungsweite Einstellungen in DATA_DIR/settings.json: erlaubte Einbettungs-Domains,
// Veröffentlichungsziele und der SSH-Schlüssel des Dienstes. Geheimnisse liegen nur
// verschlüsselt (SECRET_KEY, AES-256-GCM) in der Datei, und publicTarget ist der einzige
// Weg nach draußen. Die KI-Einstellungen bleiben in ihrer eigenen Datei (ai.mjs).
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { forbiddenHost, guardedFetch, LINK_LOCAL_MESSAGE } from "./netguard.mjs";
import { decrypt, encrypt } from "./secrets.mjs";
import { writeAtomic } from "./storage.mjs";
import { connectTarget, HostKeyError, normalizeDir, parseBucket } from "./transfer.mjs";

export const TARGET_TYPES = ["SFTP", "FTPS", "S3", "WebDAV"];
const SETTINGS = "settings.json";
const MAX_ORIGINS = 50;
const MAX_TARGETS = 50;
const NO_KEY = "Veröffentlichungsziele brauchen SECRET_KEY, sonst lassen sich Zugangsdaten nicht verschlüsselt speichern.";
const PROBE_MS = 15000;

/**
 * Prüft Ursprünge für frame-ancestors. Im Header landet nur, was als reiner Ursprung
 * durchgeht: Leerzeichen und Semikolon können keine weitere Direktive einschleusen.
 */
export function parseOrigins(list) {
  if (!Array.isArray(list) || list.length > MAX_ORIGINS) throw Error("Ungültige Liste erlaubter Domains.");
  const seen = new Set();
  for (const value of list) {
    const text = typeof value === "string" ? value.trim().replace(/\/$/, "") : "";
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      throw Error("Keine gültige Adresse: " + String(value).slice(0, 100));
    }
    if (!/^https?:$/.test(parsed.protocol) || parsed.origin !== text || !/^[a-z0-9.:[\]/-]+$/i.test(text))
      throw Error("Bitte nur Adressen wie https://www.beispiel.de angeben, ohne Pfad: " + text.slice(0, 100));
    seen.add(parsed.origin);
  }
  return [...seen];
}

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/** Adresse eines Ziels oder der Veröffentlichung: nur http(s), ohne Zugangsdaten und Anhängsel. */
function webAddress(value, label, { https = false } = {}) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw Error(label + " ist keine gültige Adresse.");
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error(label + " muss eine einfache http(s)-Adresse ohne Zugangsdaten sein.");
  if (forbiddenHost(url.hostname)) throw Error(label + ": " + LINK_LOCAL_MESSAGE);
  // Zugangsdaten gehen nur verschlüsselt über die Leitung; Ausnahme lokale Simulatoren.
  if (https && url.protocol !== "https:" && !LOOPBACK.test(url.hostname))
    throw Error(label + " muss mit https beginnen, sonst gingen die Zugangsdaten unverschlüsselt über die Leitung.");
  return url.origin + url.pathname.replace(/\/+$/, "");
}
const plain = (value, label, max) => {
  const text = String(value ?? "").trim();
  if (!text || text.length > max || /[\x00-\x1f\x7f]/.test(text)) throw Error(label + " fehlt oder ist ungültig.");
  return text;
};
function hostName(value) {
  const text = String(value ?? "").trim();
  const ok = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(text) || isIP(text) === 6;
  if (!ok) throw Error("Host fehlt oder ist ungültig (nur Name oder IP-Adresse, ohne https:// und ohne Pfad).");
  if (forbiddenHost(text)) throw Error("Host: " + LINK_LOCAL_MESSAGE);
  return text;
}
const portOf = (value, fallback) => {
  const port = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Port muss zwischen 1 und 65535 liegen.");
  return port;
};

/** Aus der Eingabe des Formulars werden nur diese Felder übernommen. */
export function cleanTarget(input) {
  if (!input || typeof input !== "object") throw Error("Ungültiges Ziel.");
  if (!TARGET_TYPES.includes(input.type)) throw Error("Unbekannter Zieltyp.");
  const type = input.type;
  const base = { type, name: plain(input.name, "Name", 100), publicUrl: webAddress(input.publicUrl, "Öffentliche Adresse") };
  if (type === "SFTP" || type === "FTPS") {
    const auth = type === "SFTP" && input.auth === "key" ? "key" : "password";
    return {
      ...base,
      auth,
      host: hostName(input.host),
      port: portOf(input.port, type === "SFTP" ? 22 : 21),
      user: plain(input.user, "Benutzer", 200),
      dir: normalizeDir(input.dir),
    };
  }
  if (type === "S3") {
    const dir = plain(input.dir, "Bucket", 300).replace(/^\/+|\/+$/g, "");
    if (dir.split("/").some((s) => !/^[\w.-]+$/.test(s) || s === "." || s === ".."))
      throw Error("Bucket und Präfix dürfen nur Buchstaben, Ziffern, Punkt, Bindestrich und Schrägstrich enthalten.");
    if (!parseBucket(dir).bucket) throw Error("Bucket fehlt.");
    const region = String(input.region ?? "").trim() || "us-east-1";
    if (!/^[a-z0-9-]{1,40}$/.test(region)) throw Error("Ungültige Region.");
    return { ...base, auth: "password", host: webAddress(input.host, "Endpunkt", { https: true }), user: plain(input.user, "Zugriffsschlüssel", 200), dir, region };
  }
  return { ...base, auth: "password", host: webAddress(input.host, "WebDAV-Adresse", { https: true }), user: plain(input.user, "Benutzer", 200), dir: "" };
}

/** Das geht an den Browser. Nur aufgezählte Felder, Geheimnisse erscheinen als hasSecret. */
export function publicTarget(t) {
  return {
    id: t.id,
    type: t.type,
    name: t.name,
    host: t.host,
    port: t.port,
    user: t.user,
    dir: t.dir,
    region: t.region,
    publicUrl: t.publicUrl,
    auth: t.auth,
    hasSecret: !!t.secret,
    hostKeyFingerprint: t.hostKeyFingerprint,
    pendingFingerprint: t.pendingFingerprint,
    lastCheck: t.lastCheck,
  };
}

function sshString(bytes) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  return Buffer.concat([size, Buffer.from(bytes)]);
}
/** Eigener ed25519-Schlüssel des Dienstes im OpenSSH-Format; node:crypto kennt das Format nicht. */
export function generateSshKey(comment = "rundgaenge@helios") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url"),
    seed = Buffer.from(privateKey.export({ format: "jwk" }).d, "base64url");
  const name = sshString("ssh-ed25519");
  const blob = Buffer.concat([name, sshString(pub)]);
  const check = randomBytes(4);
  let inner = Buffer.concat([check, check, blob, sshString(Buffer.concat([seed, pub])), sshString(comment)]);
  const padding = (8 - (inner.length % 8)) % 8;
  inner = Buffer.concat([inner, Buffer.from(Array.from({ length: padding }, (_, i) => i + 1))]);
  const count = Buffer.alloc(4);
  count.writeUInt32BE(1);
  const none = sshString("none");
  const body = Buffer.concat([Buffer.from("openssh-key-v1\0"), none, none, sshString(""), count, sshString(blob), sshString(inner)]);
  const lines = body.toString("base64").match(/.{1,70}/g).join("\n");
  return {
    publicKey: `ssh-ed25519 ${blob.toString("base64")} ${comment}`,
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines}\n-----END OPENSSH PRIVATE KEY-----\n`,
  };
}

/** Lädt settings.json. Eine Datei, die nicht lesbar ist, stoppt den Start, wie projects.json. */
export async function createSettings(dir, { secretKey = null, log = () => {} } = {}) {
  const file = path.join(dir, SETTINGS);
  let stored = {};
  try {
    stored = JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw Error("settings.json ist nicht lesbar (" + e.message + ")");
  }
  let embedOrigins = [];
  try {
    embedOrigins = parseOrigins(stored.embed?.allowedOrigins || []);
  } catch (e) {
    // Von Hand verdorben: lieber streng starten, als den Header aus Unklarem zu bauen.
    log("warning", { message: "settings.json: erlaubte Domains ignoriert. " + e.message });
  }
  const targets = Array.isArray(stored.targets) ? stored.targets : [];
  let sshKey = stored.sshKey || null;
  let queue = Promise.resolve();
  function persist() {
    const text = JSON.stringify({ embed: { allowedOrigins: embedOrigins }, targets, sshKey });
    queue = queue.catch(() => {}).then(() => writeAtomic(file, text));
    return queue;
  }
  const aad = (id) => "helios:target:" + id;
  function needKey() {
    if (!secretKey) throw Object.assign(Error(NO_KEY), { status: 409 });
  }
  const find = (id) => {
    const t = targets.find((x) => x.id === id);
    if (!t) throw Object.assign(Error("Ziel nicht gefunden."), { status: 404 });
    return t;
  };

  async function serviceKey() {
    needKey();
    if (!sshKey) {
      const { publicKey, privateKey } = generateSshKey();
      sshKey = { publicKey, private: encrypt(secretKey, privateKey, "helios:ssh-key") };
      await persist();
      log("ssh_key_created", {});
    }
    return sshKey;
  }
  /** Passwort oder Schlüssel eines Ziels. Bleibt im Server und wird nie protokolliert. */
  async function secretOf(t) {
    needKey();
    try {
      if (t.type === "SFTP" && t.auth === "key") return decrypt(secretKey, (await serviceKey()).private, "helios:ssh-key").toString("utf8");
      if (!t.secret) throw Object.assign(Error("Für dieses Ziel sind keine Zugangsdaten gespeichert."), { status: 409 });
      return decrypt(secretKey, t.secret, aad(t.id)).toString("utf8");
    } catch (e) {
      if (e.status) throw e;
      throw Object.assign(Error("Zugangsdaten nicht lesbar. Wurde SECRET_KEY geändert? Bitte neu eingeben."), { status: 409 });
    }
  }

  async function save(id, input) {
    needKey();
    const clean = cleanTarget(input);
    const old = id ? find(id) : null;
    if (!old && targets.length >= MAX_TARGETS) throw Error("Zu viele Ziele.");
    const secret = typeof input.secret === "string" && input.secret ? input.secret : null;
    if (secret && (secret.length > 8192 || /[\r\n\0]/.test(secret))) throw Error("Die Zugangsdaten enthalten ungültige Zeichen.");
    const sameServer = old && old.type === clean.type && old.host === clean.host && old.port === clean.port;
    const needsSecret = !(clean.type === "SFTP" && clean.auth === "key");
    // Ein gespeichertes Passwort geht nie ungefragt an einen anderen Server.
    if (needsSecret && !secret && !(sameServer && old.secret && old.auth === clean.auth))
      throw Error("Bitte Passwort oder Schlüssel eingeben.");
    const next = { ...clean, id: old?.id || randomUUID() };
    if (needsSecret) next.secret = secret ? encrypt(secretKey, secret, aad(next.id)) : old.secret;
    if (sameServer && old.hostKeyFingerprint) next.hostKeyFingerprint = old.hostKeyFingerprint;
    const unchanged = sameServer && !secret && ["user", "dir", "publicUrl", "auth", "region"].every((k) => old[k] === clean[k]);
    if (unchanged && old.lastCheck) next.lastCheck = old.lastCheck;
    if (old) targets[targets.indexOf(old)] = next;
    else targets.push(next);
    await persist();
    log("target_saved", { target: next.id, type: next.type });
    return publicTarget(next);
  }
  async function remove(id) {
    targets.splice(targets.indexOf(find(id)), 1);
    await persist();
    log("target_deleted", { target: id });
  }
  /** Bestätigt den zuletzt gesehenen Fingerabdruck; ein geänderter muss ausdrücklich ersetzt werden. */
  async function trust(id, { fingerprint, replace } = {}) {
    const t = find(id);
    if (!t.pendingFingerprint || fingerprint !== t.pendingFingerprint)
      throw Object.assign(Error("Dieser Fingerabdruck wurde nicht gerade gesehen. Bitte die Verbindung erneut testen."), { status: 409 });
    if (t.hostKeyFingerprint && replace !== true)
      throw Object.assign(Error("Der Server hat einen anderen Fingerabdruck als bestätigt."), { status: 409 });
    t.hostKeyFingerprint = t.pendingFingerprint;
    delete t.pendingFingerprint;
    delete t.lastCheck;
    await persist();
    log("target_trusted", { target: id });
    return publicTarget(t);
  }
  /** Schreibt ein Testergebnis, aber nur auf die Fassung, die getestet wurde. */
  async function note(t, change) {
    if (!targets.includes(t)) return false;
    Object.assign(t, change);
    if (!change.pendingFingerprint) delete t.pendingFingerprint;
    await persist();
    return true;
  }
  /**
   * Verbindungstest: verbinden, Datei schreiben, öffentlich abrufen, löschen.
   * Der Abruf ist nur ein Vergleich; die Antwort geht nie an den Browser.
   */
  async function test(id, { connect = connectTarget, fetcher, lookup } = {}) {
    const t = find(id);
    const web = fetcher ?? ((url, init) => guardedFetch(url, init, { lookup }));
    const outdated = () => ({ status: "error", message: "Das Ziel wurde während des Tests geändert. Bitte erneut testen.", target: publicTarget(find(id)) });
    const fail = async (message) => {
      if (!(await note(t, { lastCheck: { at: new Date().toISOString(), ok: false, message } }))) return outdated();
      return { status: "error", message, target: publicTarget(t) };
    };
    let secret, connection;
    try {
      secret = await secretOf(t);
      connection = await connect(t, secret, { fetcher, lookup });
    } catch (e) {
      if (e instanceof HostKeyError) {
        if (!(await note(t, { pendingFingerprint: e.fingerprint, lastCheck: undefined }))) return outdated();
        delete t.lastCheck;
        return {
          status: e.kind === "changed" ? "fingerprint-changed" : "fingerprint",
          fingerprint: e.fingerprint,
          message: e.message,
          target: publicTarget(t),
        };
      }
      return fail(scrub(e.message, secret));
    }
    const name = ".helios-test-" + randomBytes(8).toString("hex") + ".txt";
    const content = "Helios Verbindungstest " + name;
    let message = null;
    try {
      await connection.mkdirp("");
      await connection.put(name, Buffer.from(content), "text/plain; charset=utf-8");
      try {
        message = await probe(`${t.publicUrl}/${name}`, content, web);
      } finally {
        await connection.del(name);
      }
    } catch (e) {
      message = scrub(e.message, secret);
    } finally {
      await connection.close().catch(() => {});
    }
    if (message) return fail(message);
    if (!(await note(t, { lastCheck: { at: new Date().toISOString(), ok: true } }))) return outdated();
    log("target_checked", { target: id });
    return { status: "ok", target: publicTarget(t) };
  }

  return {
    embedOrigins: () => embedOrigins,
    async setEmbedOrigins(list) {
      embedOrigins = parseOrigins(list);
      await persist();
      log("embed_origins_changed", { count: embedOrigins.length });
      return embedOrigins;
    },
    available: !!secretKey,
    list: () => targets.map(publicTarget),
    target: (id) => targets.find((t) => t.id === id) || null,
    origins() {
      return targets.map((t) => new URL(t.publicUrl).origin);
    },
    secretOf,
    save,
    remove,
    trust,
    test,
    note,
    publicKey: async () => (await serviceKey()).publicKey,
  };
}

/** Prüft, ob die Testdatei über die öffentliche Adresse ankommt. Liefert einen Fehlertext oder null. */
async function probe(url, expected, fetcher) {
  let response;
  try {
    response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(PROBE_MS) });
  } catch (e) {
    if (e.code === "LINK_LOCAL") return "Öffentliche Adresse: " + LINK_LOCAL_MESSAGE;
    return "Testdatei über die öffentliche Adresse nicht abrufbar (" + (e.cause?.code || e.code || e.name) + ").";
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    return "Die öffentliche Adresse leitet weiter. Bitte die endgültige Adresse eintragen.";
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return `Testdatei über die öffentliche Adresse nicht abrufbar (Status ${response.status}). Passt sie zum Zielordner?`;
  }
  const reader = response.body.getReader();
  let text = "";
  while (text.length < expected.length + 1) {
    const { done, value } = await reader.read();
    if (done) break;
    text += Buffer.from(value).toString("utf8");
  }
  await reader.cancel().catch(() => {});
  return text.trim() === expected ? null : "Die öffentliche Adresse zeigt eine andere Datei. Passt sie zum Zielordner?";
}

/** Entfernt ein Geheimnis aus einem Fehlertext, falls eine Gegenstelle es zurückgibt. */
export function scrub(text, secret) {
  const message = String(text ?? "");
  return secret ? message.split(secret).join("***") : message;
}
