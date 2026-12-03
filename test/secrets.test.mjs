import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { randomBytes, createCipheriv } from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  parseSecretKey,
  generateSecretKey,
  encrypt,
  decrypt,
  encryptJson,
  decryptJson,
} from "../secrets.mjs";
import { createAiService } from "../ai.mjs";

test("SECRET_KEY: 32 Byte base64, sonst klare Fehlermeldung", () => {
  assert.equal(parseSecretKey(""), null);
  assert.equal(parseSecretKey(undefined), null);
  assert.equal(parseSecretKey(generateSecretKey()).length, 32);
  assert.throws(() => parseSecretKey("zu-kurz"), /32 Byte/);
  assert.throws(() => parseSecretKey(randomBytes(16).toString("base64")), /32 Byte/);
  assert.throws(() => parseSecretKey("ä".repeat(44)), /32 Byte/);
});

test("AES-256-GCM: Hin und zurück, falscher Schlüssel und Manipulation scheitern", () => {
  const key = parseSecretKey(generateSecretKey());
  const box = encryptJson(key, { user: "sftp", password: "geheim-1" }, "ziel:1");
  assert.equal(box.alg, "aes-256-gcm");
  assert.ok(!JSON.stringify(box).includes("geheim-1"));
  assert.deepEqual(decryptJson(key, box, "ziel:1"), { user: "sftp", password: "geheim-1" });
  assert.throws(() => decryptJson(key, box, "ziel:2"));
  assert.throws(() => decrypt(parseSecretKey(generateSecretKey()), box, "ziel:1"));
  const tampered = { ...box, data: Buffer.from("x" + box.data).toString("base64") };
  assert.throws(() => decrypt(key, tampered, "ziel:1"));
  // zwei Verschlüsselungen desselben Texts unterscheiden sich (zufälliger IV)
  assert.notEqual(encrypt(key, "a").data + encrypt(key, "a").iv, encrypt(key, "a").data + encrypt(key, "a").iv);
});

function legacyEncrypt(master, value) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", master, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return JSON.stringify({
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

test("Migration: mit alter Masterdatei verschlüsselte KI-Schlüssel werden auf SECRET_KEY umgeschlüsselt", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-migrate-"));
  try {
    const master = randomBytes(32);
    await writeFile(path.join(dir, "ai-master.key"), master);
    await writeFile(
      path.join(dir, "ai-settings.enc.json"),
      legacyEncrypt(master, { apiKey: "sk-test-alt-nicht-echt", model: "gpt-4.1" }),
    );
    const secretKey = parseSecretKey(generateSecretKey());
    const events = [];
    const ai = await createAiService(dir, fetch, { secretKey, log: (e) => events.push(e) });
    assert.deepEqual(events, ["secrets_migrated"]);
    const files = await readdir(dir);
    assert.ok(!files.includes("ai-master.key"), "Masterdatei ist nicht mehr aktiv");
    assert.ok(files.includes("ai-master.key.migriert"));
    const stored = JSON.parse(await readFile(path.join(dir, "ai-settings.enc.json"), "utf8"));
    assert.equal(stored.key, "SECRET_KEY");
    assert.ok(!JSON.stringify(stored).includes("sk-test"));
    assert.equal((await ai.settings()).configured, true);
    // mit der alten Masterdatei allein nicht mehr lesbar
    assert.throws(() => decrypt(master, stored));
    assert.equal(decryptJson(secretKey, stored, "helios:ai-settings").apiKey, "sk-test-alt-nicht-echt");
    // zweiter Start: keine erneute Migration, Einstellungen weiter lesbar
    const again = await createAiService(dir, fetch, { secretKey, log: (e) => events.push(e) });
    assert.deepEqual(events, ["secrets_migrated"]);
    assert.equal((await again.settings()).configured, true);
    // ohne SECRET_KEY: klare Meldung statt stiller Neuanlage
    const without = await createAiService(dir, fetch);
    await assert.rejects(without.settings(), /SECRET_KEY fehlt/);
    // falscher SECRET_KEY: nicht entschlüsselbar
    const wrong = await createAiService(dir, fetch, { secretKey: parseSecretKey(generateSecretKey()) });
    await assert.rejects(wrong.settings(), /nicht entschlüsselt/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Mit SECRET_KEY entsteht keine Masterdatei in /data", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-secret-"));
  try {
    const secretKey = parseSecretKey(generateSecretKey());
    const ai = await createAiService(dir, fetch, { secretKey });
    await ai.save({ apiKey: "sk-test-neu-nicht-echt", model: "gpt-4.1" });
    const files = await readdir(dir);
    assert.deepEqual(files.sort(), ["ai-settings.enc.json"]);
    assert.ok(!(await readFile(path.join(dir, "ai-settings.enc.json"), "utf8")).includes("sk-test"));
    assert.equal((await ai.settings()).configured, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
