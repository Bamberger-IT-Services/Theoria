// Verschlüsselung von Geheimnissen (KI-Schlüssel, später Zugangsdaten der Ziele)
// mit AES-256-GCM. Der Schlüssel kommt aus SECRET_KEY (32 Byte, base64) und
// liegt bewusst NICHT in /data: eine Sicherung des Volumes allein reicht
// nicht, um die Geheimnisse zu lesen.
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

export const SECRET_KEY_HINT =
  "SECRET_KEY muss 32 Byte lang und base64-kodiert sein (erzeugen mit: openssl rand -base64 32).";

/** Liest SECRET_KEY aus einem Text; leer → null, ungültig → Fehler. */
export function parseSecretKey(value) {
  if (value === undefined || value === null || String(value).trim() === "")
    return null;
  const text = String(value).trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) throw Error(SECRET_KEY_HINT);
  const key = Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (key.length !== 32) throw Error(SECRET_KEY_HINT);
  return key;
}

/** Erzeugt einen neuen Schlüssel als base64-Text (für Startdateien/Tests). */
export function generateSecretKey() {
  return randomBytes(32).toString("base64");
}

function checkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error("Interner Fehler: Schlüssel muss 32 Byte lang sein.");
}

/**
 * Verschlüsselt Text oder Buffer. Ergebnis ist ein JSON-taugliches Objekt
 * { v, alg, iv, tag, data } (base64). `aad` bindet den Inhalt optional an einen
 * Zweck (z. B. "ai-settings"), damit Geheimtexte nicht vertauscht werden können.
 */
export function encrypt(key, plaintext, aad) {
  checkKey(key);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([
    cipher.update(Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext))),
    cipher.final(),
  ]);
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

/** Entschlüsselt ein Objekt aus encrypt(); wirft bei falschem Schlüssel oder Manipulation. */
export function decrypt(key, box, aad) {
  checkKey(key);
  if (!box || typeof box.iv !== "string" || typeof box.tag !== "string" || typeof box.data !== "string")
    throw Error("Verschlüsselte Daten sind unvollständig.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(box.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(box.data, "base64")),
    decipher.final(),
  ]);
}

export const encryptJson = (key, value, aad) => encrypt(key, JSON.stringify(value), aad);
export const decryptJson = (key, box, aad) => JSON.parse(decrypt(key, box, aad).toString("utf8"));
