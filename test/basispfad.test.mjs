import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, expectStartFailure, login, TEST_PASSWORD } from "./helpers.mjs";
import { createAuth } from "../auth.mjs";

const IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const REF = /^\/bilder\/[0-9a-f]{64}\.png$/;

const tempDir = () => mkdtemp(path.join(os.tmpdir(), "helios-basis-"));

/** Legt einen veröffentlichten Rundgang mit einem Bild an; base enthält den Basis-Pfad. */
async function publishedTour(base, headers) {
  const created = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
  const draft = { ...created, title: "Pfadtest", scenes: [{ id: "flur", name: "Flur", image: IMAGE, hotspots: [] }] };
  const saved = await fetch(base + "/api/projects/" + created.id, { method: "PUT", headers, body: JSON.stringify(draft) });
  assert.equal(saved.status, 200);
  assert.equal((await fetch(base + "/api/projects/" + created.id + "/publish", { method: "POST", headers })).status, 200);
  return created;
}

test("BASE_PATH=/rundgang: nur unter dem Präfix erreichbar, Weiterleitungen und Anmeldeseite mit Präfix", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, BASE_PATH: "/rundgang/" });
  try {
    const root = server.base("combined");
    const base = root + "/rundgang";
    // Außerhalb des Präfixes gibt es nichts, auch nicht /health.
    for (const route of ["/", "/health", "/login", "/api/session", "/rundgangx/health", "/r/abc"])
      assert.equal((await fetch(root + route, { redirect: "manual" })).status, 404, route);

    const bare = await fetch(base + "?objectId=b1", { redirect: "manual" });
    assert.equal(bare.status, 308);
    assert.equal(bare.headers.get("location"), "/rundgang/?objectId=b1");

    assert.equal(await (await fetch(base + "/health")).text(), '{"status":"ok"}');

    const toLogin = await fetch(base + "/?objectId=b1&unitId=w2", { redirect: "manual" });
    assert.equal(toLogin.status, 303);
    assert.equal(toLogin.headers.get("location"), "/rundgang/login?weiter=" + encodeURIComponent("/?objectId=b1&unitId=w2"));

    const loginHtml = await (await fetch(base + "/login")).text();
    assert.match(loginHtml, /<meta name="base-path" content="\/rundgang">/);
    assert.match(loginHtml, /href="\/rundgang\/login\.css"/);
    assert.match(loginHtml, /src="\/rundgang\/login\.js"/);
    assert.doesNotMatch(loginHtml, /(href|src)="\/(?!rundgang)/);

    const css = await (await fetch(base + "/style.css")).text();
    assert.match(css, /url\("\/rundgang\/fonts\/roboto-latin-400-normal\.woff2"\)/);
    assert.doesNotMatch(css, /url\("\/fonts\//);

    const r = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: root },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie"), /; Path=\/rundgang; HttpOnly/);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("BASE_PATH: Editor, Bilder und Viewer unter dem Präfix; gespeicherte Daten bleiben pfadneutral", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, BASE_PATH: "/rundgang" });
  try {
    const root = server.base("combined");
    const base = root + "/rundgang";
    const { headers } = await login(base);
    const editorHtml = await (await fetch(base + "/", { headers })).text();
    assert.match(editorHtml, /<meta name="base-path" content="\/rundgang">/);
    assert.match(editorHtml, /src="\/rundgang\/app\.js"/);
    assert.match(editorHtml, /href="\/rundgang\/"/);
    assert.match(editorHtml, /href="\/rundgang\/brand\/favicon\.svg"/);

    const p = await publishedTour(base, headers);
    // Der Browser bekommt Verweise mit Präfix und schickt sie so zurück.
    const draft = await (await fetch(base + "/api/projects/" + p.id, { headers })).json();
    const ref = draft.scenes[0].image;
    assert.match(ref, /^\/rundgang\/bilder\/[0-9a-f]{64}\.png$/);
    const again = await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(draft) });
    assert.equal(again.status, 200);
    assert.equal((await again.json()).scenes[0].image, ref);

    // Gespeichert ohne Präfix, auch der veröffentlichte Stand.
    const stored = JSON.parse(await readFile(path.join(dir, "projects.json"), "utf8"))[p.id];
    assert.match(stored.scenes[0].image, REF);
    assert.match(stored.published.scenes[0].image, REF);
    assert.ok(!JSON.stringify(stored).includes("/rundgang"));

    // Ohne Anmeldung: veröffentlichtes Bild, öffentlicher Viewer, öffentliche Daten.
    assert.equal((await fetch(root + ref)).status, 200);
    assert.equal((await fetch(root + ref.replace("/rundgang", ""))).status, 404);
    const viewer = await fetch(base + "/r/" + p.publicId);
    assert.equal(viewer.status, 200);
    const viewerHtml = await viewer.text();
    assert.match(viewerHtml, /src="\/rundgang\/viewer\.js"/);
    assert.match(viewerHtml, /<meta name="base-path"/);
    const tour = await (await fetch(base + "/api/public/" + p.publicId)).json();
    assert.equal(tour.scenes[0].image, ref);
    assert.equal((await fetch(root + "/r/" + p.publicId)).status, 404);

    const published = await (await fetch(base + "/api/projects/" + p.id + "/publish", { method: "POST", headers })).json();
    assert.equal(published.url, "/rundgang/r/" + p.publicId);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Ohne BASE_PATH bleibt alles wie bisher; bestehende Daten laufen mit Präfix weiter", async () => {
  const dir = await tempDir();
  let first = await startServer({ DATA_DIR: dir });
  let id, publicId;
  try {
    const base = first.base("combined");
    const { headers } = await login(base);
    const p = await publishedTour(base, headers);
    ({ id, publicId } = p);
    const draft = await (await fetch(base + "/api/projects/" + id, { headers })).json();
    assert.match(draft.scenes[0].image, REF);
    const html = await (await fetch(base + "/login")).text();
    assert.doesNotMatch(html, /base-path/);
    assert.match(html, /href="\/login\.css"/);
    assert.equal((await fetch(base + "/health")).status, 200);
    const r = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    });
    assert.match(r.headers.get("set-cookie"), /; Path=\/; HttpOnly/);
    const redirect = await fetch(base + "/?objectId=b1", { redirect: "manual" });
    assert.equal(redirect.headers.get("location"), "/login?weiter=" + encodeURIComponent("/?objectId=b1"));
  } finally {
    await first.stop();
  }
  // Dieselben Daten, jetzt unter /rundgang.
  const second = await startServer({ DATA_DIR: dir, BASE_PATH: "/rundgang" });
  try {
    const base = second.base("combined") + "/rundgang";
    const tour = await (await fetch(base + "/api/public/" + publicId)).json();
    assert.match(tour.scenes[0].image, /^\/rundgang\/bilder\//);
    assert.equal((await fetch(second.base("combined") + tour.scenes[0].image)).status, 200);
  } finally {
    await second.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("BASE_PATH: ungültige Werte stoppen den Start", async () => {
  for (const value of ["rundgang", "/run gang", "/a//b", "/rund?gang", "https://x.test/rundgang", "/..", "/.", "/rundgang/..", "/a/./b", "/a/../b"]) {
    const { code, stderr } = await expectStartFailure({ BASE_PATH: value });
    assert.notEqual(code, 0, value);
    assert.match(stderr, /BASE_PATH/, value);
  }
});

/** Liefert /api/distribution der Verwaltung (angemeldet). */
async function distribution(adminBase) {
  const { headers } = await login(adminBase);
  const r = await fetch(adminBase + "/api/distribution", { headers });
  assert.equal(r.status, 200);
  return r.json();
}

test("BASE_PATH: öffentliche Adresse für Link, Einbettcode und QR enthält den Basis-Pfad", async () => {
  const dir = await tempDir();
  const withBase = await startServer({ DATA_DIR: dir, PUBLIC_ORIGIN: "https://helios.example", BASE_PATH: "/rundgang" });
  try {
    const info = await distribution(withBase.base("combined") + "/rundgang");
    assert.equal(info.publicBase, "https://helios.example/rundgang");
    assert.equal(info.configured, true);
  } finally {
    await withBase.stop();
  }
  const without = await startServer({ DATA_DIR: dir, PUBLIC_ORIGIN: "https://helios.example" });
  try {
    const info = await distribution(without.base("combined"));
    assert.equal(info.publicBase, "https://helios.example");
    assert.equal(info.configured, true);
  } finally {
    await without.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("BASE_PATH bei getrennten Ports: geratene öffentliche Adresse enthält den Basis-Pfad", async () => {
  const dir = await tempDir();
  const server = await startServer({ DATA_DIR: dir, PORT: undefined, PUBLIC_PORT: "0", ADMIN_PORT: "0", BASE_PATH: "/rundgang" });
  try {
    const info = await distribution(server.base("admin") + "/rundgang");
    assert.equal(info.publicBase, "http://127.0.0.1:" + server.ports.public + "/rundgang");
    assert.equal(info.configured, false);
    assert.equal(info.separatePorts, true);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Cookie unter Basis-Pfad: Path und __Secure- statt __Host- hinter Proxy", () => {
  const req = () => ({ headers: {}, socket: { remoteAddress: "10.0.0.1" } });
  const auth = createAuth({ password: "pw-1234567890123456", trustProxy: true, basePath: "/rundgang" });
  const cookie = auth.login(req(), { password: "pw-1234567890123456" }).headers["Set-Cookie"];
  assert.match(cookie, /^__Secure-helios_session=.*; Path=\/rundgang; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
});
