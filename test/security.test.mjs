import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, expectStartFailure, login, TEST_PASSWORD } from "./helpers.mjs";

const IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const ADMIN_ORIGIN = "https://verwaltung.example.test";

async function tempDir() {
  return mkdtemp(path.join(os.tmpdir(), "helios-security-"));
}

async function publishedTour(admin, headers) {
  const p = await (await fetch(admin + "/api/projects", { method: "POST", headers, body: "{}" })).json();
  p.title = "Sicherheitstest";
  p.scenes = [{ id: "flur", name: "Flur", image: IMAGE, hotspots: [] }];
  assert.equal((await fetch(admin + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(p) })).status, 200);
  assert.equal((await fetch(admin + "/api/projects/" + p.id + "/publish", { method: "POST", headers })).status, 200);
  return p;
}

test("Zwei Listener: öffentlicher Port kennt nur Rundgänge, Verwaltung Editor und API; Header je Port", async () => {
  const dir = await tempDir();
  const server = await startServer({
    DATA_DIR: dir,
    PUBLIC_PORT: "0",
    ADMIN_PORT: "0",
    EMBED_ORIGINS: "https://www.kunde.example https://helios.example",
    HELIOS_ORIGIN: "https://helios.example",
  });
  try {
    const pub = server.base("public"), admin = server.base("admin");
    assert.notEqual(pub, admin);
    const { headers } = await login(admin);
    const p = await publishedTour(admin, headers);

    for (const route of ["/", "/index.html", "/api/projects", "/app.js", "/ai-ui.js", "/panorama-import.js", "/auth.js", "/login", "/login.js", "/api/session", "/api/ai/settings", "/../server.mjs", "/fonts/../app.js"])
      assert.equal((await fetch(pub + route)).status, 404, "öffentlich gesperrt: " + route);
    assert.equal((await fetch(pub + "/api/login", { method: "POST", body: "{}" })).status, 404);
    assert.equal((await fetch(pub + "/api/projects/" + p.id + "/unpublish", { method: "POST" })).status, 404);

    const health = await fetch(pub + "/health");
    assert.equal(health.status, 200);
    assert.equal(await health.text(), '{"status":"ok"}');
    for (const route of ["/r/" + p.publicId, "/viewer.js", "/pano.js", "/three.module.js", "/style.css"])
      assert.equal((await fetch(pub + route)).status, 200, "öffentlich erreichbar: " + route);
    const viewerHtml = await (await fetch(pub + "/r/" + p.publicId)).text();
    assert.match(viewerHtml, /viewer\.js/);
    assert.doesNotMatch(viewerHtml, /app\.js/);
    const tour = await fetch(pub + "/api/public/" + p.publicId);
    assert.equal(tour.status, 200);
    assert.equal((await tour.json()).title, "Sicherheitstest");
    assert.equal((await fetch(pub + "/api/public/unbekannt")).status, 404);

    // Header öffentlich
    const r = await fetch(pub + "/r/" + p.publicId, { method: "HEAD" });
    assert.equal(r.status, 200);
    const csp = r.headers.get("content-security-policy");
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /img-src 'self';/);
    assert.match(csp, /frame-ancestors 'self' https:\/\/www\.kunde\.example https:\/\/helios\.example/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.ok(r.headers.get("referrer-policy"));
    assert.match(r.headers.get("permissions-policy"), /camera=\(\)/);
    assert.equal(r.headers.get("x-robots-tag"), null);
    assert.equal(tour.headers.get("cache-control"), "no-store");

    // Header Verwaltung
    const a = await fetch(admin + "/api/projects", { headers });
    assert.equal(a.status, 200);
    assert.match(a.headers.get("content-security-policy"), /frame-ancestors https:\/\/helios\.example(;|$)/);
    assert.equal(a.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(a.headers.get("cache-control"), "no-store");
    assert.equal(a.headers.get("x-content-type-options"), "nosniff");
    assert.match(a.headers.get("permissions-policy"), /microphone=\(\)/);
    // Verwaltung zeigt zur Vorschau auch /r/
    assert.equal((await fetch(admin + "/r/" + p.publicId)).status, 200);
    // Anmeldeseite in der Verwaltung
    assert.equal((await fetch(admin + "/login")).status, 200);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Anmeldung, CSRF, Origin-Prüfung, Abmelden, Sperre und Protokoll", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, PUBLIC_PORT: "0", ADMIN_PORT: "0", ADMIN_ORIGIN });
  try {
    const admin = server.base("admin");
    // ohne Anmeldung: Editor → Anmeldeseite, API → 401, kein Basic-Dialog
    const start = await fetch(admin + "/", { redirect: "manual" });
    assert.equal(start.status, 303);
    assert.equal(start.headers.get("location"), "/login");
    const denied = await fetch(admin + "/api/projects");
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("www-authenticate"), null);
    const basic = "Basic " + Buffer.from("helios:" + TEST_PASSWORD).toString("base64");
    assert.equal((await fetch(admin + "/api/projects", { headers: { Authorization: basic } })).status, 401, "Basic nur mit ALLOW_BASIC_AUTH");

    const session = await login(admin);
    const json = { "Content-Type": "application/json", Cookie: session.cookie };
    assert.equal((await fetch(admin + "/api/session", { headers: json })).status, 200);
    // Schreiben ohne CSRF-Token → 403
    assert.equal((await fetch(admin + "/api/projects", { method: "POST", headers: json, body: "{}" })).status, 403);
    // mit Token, aber fremdem Ursprung → 403
    const withToken = { ...json, "X-CSRF-Token": session.csrfToken };
    assert.equal((await fetch(admin + "/api/projects", { method: "POST", headers: { ...withToken, Origin: "https://angreifer.example" }, body: "{}" })).status, 403);
    assert.equal((await fetch(admin + "/api/projects", { method: "POST", headers: { ...withToken, Origin: "null" }, body: "{}" })).status, 403);
    assert.equal((await fetch(admin + "/api/projects", { method: "POST", headers: { ...withToken, Origin: ADMIN_ORIGIN, "Sec-Fetch-Site": "cross-site" }, body: "{}" })).status, 403);
    // mit Token und ADMIN_ORIGIN → erlaubt
    assert.equal((await fetch(admin + "/api/projects", { method: "POST", headers: { ...withToken, Origin: ADMIN_ORIGIN }, body: "{}" })).status, 201);
    // Veröffentlichen/Zurücknehmen wird protokolliert
    const headers = { ...withToken, Origin: ADMIN_ORIGIN };
    const p = await publishedTour(admin, headers);
    assert.equal((await fetch(admin + "/api/projects/" + p.id + "/unpublish", { method: "POST", headers })).status, 200);
    // Abmelden beendet die Sitzung
    assert.equal((await fetch(admin + "/api/logout", { method: "POST", headers })).status, 200);
    assert.equal((await fetch(admin + "/api/projects", { headers })).status, 401);

    // Sperre nach 5 Fehlversuchen
    const attempt = (password) =>
      fetch(admin + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: ADMIN_ORIGIN }, body: JSON.stringify({ password }) });
    for (let i = 0; i < 4; i++) assert.equal((await attempt("falsch-" + i)).status, 401);
    const locked = await attempt("falsch-5");
    assert.equal(locked.status, 429);
    assert.match((await locked.json()).error, /15 Minuten gesperrt/);
    assert.equal((await attempt(TEST_PASSWORD)).status, 429, "auch richtiges Passwort während der Sperre abgelehnt");

    await new Promise((r) => setTimeout(r, 50));
    const events = server.logs.map((l) => l.event);
    for (const e of ["start", "login_success", "csrf_rejected", "origin_rejected", "tour_published", "tour_unpublished", "logout", "login_failed", "login_lockout", "login_blocked"])
      assert.ok(events.includes(e), "Protokoll enthält " + e);
    const raw = JSON.stringify(server.logs);
    assert.ok(!raw.includes(TEST_PASSWORD) && !raw.includes(session.csrfToken) && !raw.includes(session.cookie.split("=")[1]) && !raw.includes("base64,"));
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Ohne ADMIN_ORIGIN: Origin muss zum Host passen; Basic für API-Clients nur mit ALLOW_BASIC_AUTH", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, ALLOW_BASIC_AUTH: "1" });
  try {
    const base = server.base("combined");
    const basic = { Authorization: "Basic " + Buffer.from("helios:" + TEST_PASSWORD).toString("base64"), "Content-Type": "application/json" };
    assert.equal((await fetch(base + "/api/projects", { method: "POST", headers: basic, body: "{}" })).status, 201);
    assert.equal((await fetch(base + "/api/projects", { method: "POST", headers: { ...basic, Origin: "https://fremd.example" }, body: "{}" })).status, 403);
    assert.equal((await fetch(base + "/api/projects", { method: "POST", headers: { ...basic, Origin: base }, body: "{}" })).status, 201);
    // Ein-Port-Betrieb: /r/ mit öffentlichen Headern, Editor mit Verwaltungs-Headern
    assert.equal((await fetch(base + "/viewer.js")).headers.get("x-robots-tag"), null);
    assert.equal((await fetch(base + "/api/projects", { headers: basic })).headers.get("x-robots-tag"), "noindex, nofollow");
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Entwicklung ohne Passwort: ohne Anmeldung wie bisher (Vorschau)", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, NODE_ENV: "development", EDITOR_PASSWORD: "", SECRET_KEY: undefined });
  try {
    const base = server.base("combined");
    assert.equal((await fetch(base + "/")).status, 200);
    assert.equal((await fetch(base + "/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 201);
    assert.deepEqual(await (await fetch(base + "/api/session")).json(), { authRequired: false, authenticated: true });
    assert.equal((await fetch(base + "/login", { redirect: "manual" })).status, 303);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Produktion bricht ohne gültigen SECRET_KEY oder ohne Passwort mit klarer Meldung ab", async () => {
  const dir = await tempDir();
  try {
    let r = await expectStartFailure({ DATA_DIR: dir, SECRET_KEY: undefined });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /SECRET_KEY fehlt/);
    assert.match(r.stderr, /openssl rand -base64 32/);
    r = await expectStartFailure({ DATA_DIR: dir, SECRET_KEY: "zu-kurz" });
    assert.match(r.stderr, /32 Byte/);
    r = await expectStartFailure({ DATA_DIR: dir, EDITOR_PASSWORD: "" });
    assert.match(r.stderr, /EDITOR_PASSWORD fehlt/);
    r = await expectStartFailure({ DATA_DIR: dir, EMBED_ORIGINS: "https://ok.example; script-src *" });
    assert.match(r.stderr, /EMBED_ORIGINS/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
