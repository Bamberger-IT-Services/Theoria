import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm, chmod, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAuth, clientIp, ipKey, proxyList } from "../auth.mjs";
import { draftFields } from "../domain.mjs";
import { startServer, expectStartFailure, login } from "./helpers.mjs";

const IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const tempDir = () => mkdtemp(path.join(os.tmpdir(), "helios-review11-"));

function raw(base, { method = "GET", route, headers = {}, body }) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, method, path: route, headers }, (res) => {
      res.resume();
      res.once("end", () => resolve(res.statusCode));
    });
    req.once("error", reject);
    req.end(body);
  });
}

test("Vorschau ohne Passwort weist fremde Hostnamen ab (DNS-Rebinding)", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, NODE_ENV: "development", EDITOR_PASSWORD: "", SECRET_KEY: undefined });
  try {
    const base = server.base("combined");
    const evil = { Host: "evil.example", Origin: "http://evil.example", "Content-Type": "application/json" };
    assert.equal(await raw(base, { route: "/api/projects", headers: { Host: "evil.example" } }), 421);
    assert.equal(await raw(base, { method: "POST", route: "/api/projects", headers: evil, body: "{}" }), 421);
    assert.equal(await raw(base, { route: "/health", headers: { Host: "rundgaenge:3010" } }), 200);
    assert.equal(await raw(base, { route: "/api/projects", headers: { Host: "localhost:3500" } }), 200);
    assert.equal(await raw(base, { route: "/api/projects", headers: { Host: "[::1]:3500" } }), 200);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Mit Anmeldung bleibt der interne Dienstname erreichbar", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir });
  try {
    assert.equal(await raw(server.base("combined"), { route: "/api/session", headers: { Host: "rundgaenge:3011" } }), 200);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Anfrage-Limit gilt je Besucher, nicht je Proxy", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, TRUST_PROXY: "1", TRUSTED_PROXIES: "127.0.0.1" });
  try {
    const base = server.base("combined");
    const session = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ password: "test-only-password-1234" }),
    });
    const cookie = session.headers.get("set-cookie").split(";")[0];
    const { csrfToken } = await session.json();
    const headers = { Cookie: cookie, "X-CSRF-Token": csrfToken, Origin: base, "Content-Type": "application/json" };
    const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    p.settings.enquiriesEnabled = true;
    p.scenes = [{ id: "flur", name: "Flur", image: IMAGE, hotspots: [] }];
    assert.equal((await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(p) })).status, 200);
    assert.equal((await fetch(base + "/api/projects/" + p.id + "/publish", { method: "POST", headers })).status, 200);
    const ask = (ip) =>
      fetch(base + "/api/public/" + p.publicId + "/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({ name: "Test", email: "a@example.test", message: "Hallo", consent: true }),
      });
    for (let i = 0; i < 5; i++) assert.equal((await ask("203.0.113.1")).status, 201);
    assert.equal((await ask("203.0.113.1")).status, 429);
    assert.equal((await ask("203.0.113.2")).status, 201);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Speichern während des Löschens stellt den Rundgang nicht wieder her", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    const payload = JSON.stringify({ ...p, title: "Autosave" });
    // Kopf senden, löschen, erst dann den Rest des Körpers liefern.
    const { hostname, port } = new URL(base);
    const status = new Promise((resolve, reject) => {
      const req = http.request(
        { hostname, port, method: "PUT", path: "/api/projects/" + p.id, headers: { ...headers, "Content-Length": Buffer.byteLength(payload) } },
        (res) => { res.resume(); resolve(res.statusCode); },
      );
      req.once("error", reject);
      req.write(payload.slice(0, 10));
      setTimeout(async () => {
        await fetch(base + "/api/projects/" + p.id, { method: "DELETE", headers });
        req.end(payload.slice(10));
      }, 100);
    });
    assert.equal(await status, 404);
    const trash = await (await fetch(base + "/api/projects?trash=1", { headers })).json();
    assert.equal(trash.length, 1);
    assert.equal(trash[0].title, "Neuer Rundgang");
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

/** Sendet den Anfang einer Besucher-Anfrage; finish() liefert den Rest und den Status. */
function slowEnquiry(base, publicId) {
  const payload = JSON.stringify({ name: "Test", email: "a@example.test", message: "Hallo", consent: true });
  const { hostname, port } = new URL(base);
  let finish;
  const status = new Promise((resolve, reject) => {
    const req = http.request(
      { hostname, port, method: "POST", path: "/api/public/" + publicId + "/enquiries", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } },
      (res) => { res.resume(); resolve(res.statusCode); },
    );
    req.once("error", reject);
    req.write(payload.slice(0, 5));
    finish = () => req.end(payload.slice(5));
  });
  return new Promise((r) => setTimeout(r, 100)).then(() => ({ done: () => (finish(), status) }));
}

test("Langsame Besucher-Anfrage überschreibt keinen neueren Stand", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const url = (p, rest = "") => base + "/api/projects/" + p.id + rest;
    async function tour() {
      const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
      p.settings.enquiriesEnabled = true;
      p.scenes = [{ id: "flur", name: "Flur", image: IMAGE, hotspots: [] }];
      await fetch(url(p), { method: "PUT", headers, body: JSON.stringify(p) });
      await fetch(url(p, "/publish"), { method: "POST", headers });
      return p;
    }
    // Löschen währenddessen
    let p = await tour();
    let slow = await slowEnquiry(base, p.publicId);
    await fetch(url(p), { method: "DELETE", headers });
    assert.equal(await slow.done(), 404);
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
    // Zurücknehmen währenddessen
    p = await tour();
    slow = await slowEnquiry(base, p.publicId);
    await fetch(url(p, "/unpublish"), { method: "POST", headers });
    assert.equal(await slow.done(), 404);
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
    // Bearbeiten währenddessen
    p = await tour();
    slow = await slowEnquiry(base, p.publicId);
    await fetch(url(p), { method: "PUT", headers, body: JSON.stringify({ ...p, title: "Neu" }) });
    assert.equal(await slow.done(), 201);
    const after = await (await fetch(url(p), { headers })).json();
    assert.equal(after.title, "Neu");
    assert.equal(after.enquiries.length, 1);
    // Zwei Anfragen zugleich
    const [a, b] = [await slowEnquiry(base, p.publicId), await slowEnquiry(base, p.publicId)];
    assert.deepEqual(await Promise.all([a.done(), b.done()]), [201, 201]);
    assert.equal((await (await fetch(url(p), { headers })).json()).enquiries.length, 3);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Der Client kann Serverfelder nicht setzen", () => {
  const kept = draftFields({ title: "T", scenes: [], settings: {}, deletedAt: "2026-01-01", published: {}, enquiries: [], publicId: "x" });
  assert.deepEqual(Object.keys(kept).sort(), ["scenes", "settings", "title"]);
});

test("Fehlversuche: Liste bleibt begrenzt, IPv6 zählt je /64, globale Bremse", () => {
  assert.equal(ipKey("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
  assert.equal(ipKey("2001:db8:1:2:bbbb::9"), "2001:db8:1:2::/64");
  assert.equal(ipKey("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(ipKey("::1"), "0:0:0:0::/64");
  let t = 1_000_000;
  const auth = createAuth({ password: "richtig", now: () => t });
  const from = (ip) => ({ headers: {}, socket: { remoteAddress: ip } });
  for (let i = 0; i < 5; i++)
    assert.equal(auth.login(from(`2001:db8:1:2::${i + 1}`), { password: "falsch" }).status, i < 4 ? 401 : 429);
  assert.equal(auth._attempts.size, 1);
  t += 16 * 60 * 1000;
  for (let i = 0; i < 60; i++) auth.login(from("192.0.2." + (i % 250)), { password: "falsch" });
  assert.equal(auth.login(from("198.51.100.7"), { password: "richtig" }).status, 429, "globale Bremse");
  t += 16 * 60 * 1000;
  assert.equal(auth.login(from("198.51.100.8"), { password: "falsch" }).status, 401);
  assert.equal(auth._attempts.size, 1, "Abgelaufenes wird beim Fehlversuch entfernt");
});

test("X-Forwarded-For zählt nur von eingetragenen Proxys", () => {
  const trust = proxyList("172.20.0.0/16, 10.0.0.5");
  const req = (peer) => ({ headers: { "x-forwarded-for": "198.51.100.1" }, socket: { remoteAddress: peer } });
  assert.equal(clientIp(req("172.20.1.2"), trust), "198.51.100.1");
  assert.equal(clientIp(req("::ffff:10.0.0.5"), trust), "198.51.100.1");
  assert.equal(clientIp(req("172.21.0.1"), trust), "172.21.0.1");
  assert.equal(clientIp(req("172.21.0.1"), true), "198.51.100.1", "ohne Liste wie bisher");
  assert.equal(clientIp(req("172.21.0.1"), false), "172.21.0.1");
  assert.equal(proxyList(""), null);
  for (const bad of ["kein-netz", "10.0.0.1/", "10.0.0.0/8/x", "10.0.0.0/1e1", "10.0.0.0/33"])
    assert.throws(() => proxyList(bad), /TRUSTED_PROXIES/, bad);
});

test("Ungültige TRUSTED_PROXIES verhindern den Start", async () => {
  const dir = await tempDir();
  const result = await expectStartFailure({ DATA_DIR: dir, TRUSTED_PROXIES: "10.0.0.0/99" });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /TRUSTED_PROXIES/);
  await rm(dir, { recursive: true, force: true });
});

test("Schreibfehler: keine Pfade an den Browser, Stand wird nicht übernommen", { skip: process.getuid?.() === 0 }, async () => {
  const dir = await tempDir();
  const data = path.join(dir, "daten");
  await mkdir(data);
  const server = await startServer({ DATA_DIR: data });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const existing = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    await chmod(data, 0o500);
    const r = await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" });
    assert.equal(r.status, 500);
    const text = await r.text();
    // Zwei parallele Fehlschläge: Beide werden zurückgenommen.
    const put = (title) => fetch(base + "/api/projects/" + existing.id, { method: "PUT", headers, body: JSON.stringify({ ...existing, title }) });
    assert.deepEqual((await Promise.all([put("A"), put("B")])).map((x) => x.status), [500, 500]);
    assert.doesNotMatch(text, /EACCES|helios-review11|projects\.tmp/);
    await chmod(data, 0o700);
    const list = await (await fetch(base + "/api/projects", { headers })).json();
    assert.deepEqual(list.map((p) => p.title), ["Neuer Rundgang"]);
    const bad = await fetch(base + "/api/projects", { method: "POST", headers, body: "{kein json" });
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /gültiges JSON/);
    assert.equal(await raw(base, { route: "//" }), 400, "ungültige Adresse ist kein Serverfehler");
  } finally {
    await chmod(data, 0o700).catch(() => {});
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
