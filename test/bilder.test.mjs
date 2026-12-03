// Bilder als Dateien, Anfragen getrennt, Umzug alter Datenordner (Issue #13).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftChanged, validate } from "../domain.mjs";
import { draftChanges } from "../public/project-state.js";
import { auditImages, createImageStore, extractEmbeddedImages, openStorage } from "../storage.mjs";
import { expectStartFailure, login, startServer } from "./helpers.mjs";

const bytes = (n) => Buffer.from([255, 216, 255, n, 0, 16, 74, 70, 73, 70]);
const dataUrl = (n) => "data:image/jpeg;base64," + bytes(n).toString("base64");
const refOf = (n) => `/bilder/${createHash("sha256").update(bytes(n)).digest("hex")}.jpg`;
const temp = () => mkdtemp(path.join(os.tmpdir(), "helios-bilder-"));
const json = (file) => readFile(file, "utf8").then(JSON.parse);

/** Datenordner, wie ihn die Fassung vor #13 schreibt: alles in projects.json. */
function oldProject(extra = {}) {
  const scene = { id: "flur", name: "Flur", image: dataUrl(1), thumb: dataUrl(2), plan: { x: 0.2, y: 0.3 }, planSource: "manual", yaw: 10, pitch: 0, hotspots: [] };
  const open = { id: "flur", name: "Flur", image: dataUrl(1), yaw: 10, pitch: 0, plan: { x: 0.2, y: 0.3 }, hotspots: [] };
  return {
    id: "p1",
    publicId: "oeffentlich-1",
    title: "Altbestand mit „Text“ und \\ Zeichen",
    objectId: "",
    unitId: "",
    details: 'Enthält "data:image/png;base64,AAAA" als Text',
    scenes: [scene, { id: "kueche", name: "Küche", image: dataUrl(3), hotspots: [] }],
    floorplan: dataUrl(4),
    settings: { showDetails: false, showAddress: false, showFloorplan: true, enquiriesEnabled: true },
    updatedAt: "2026-11-01T10:00:00.000Z",
    published: {
      title: "Altbestand mit „Text“ und \\ Zeichen",
      scenes: [open, { id: "kueche", name: "Küche", image: dataUrl(3), hotspots: [] }],
      settings: { enquiriesEnabled: true, showDetails: false, showAddress: false, showFloorplan: true },
      floorplan: dataUrl(4),
      details: null,
      address: null,
      publishedAt: "2026-11-02T10:00:00.000Z",
    },
    enquiries: [{ id: "q1", name: "Anna", email: "a@example.test", message: "Hallo", createdAt: "2026-11-03T10:00:00.000Z" }],
    ...extra,
  };
}
async function oldDir(extra) {
  const dir = await temp();
  await writeFile(path.join(dir, "projects.json"), JSON.stringify({ p1: oldProject(extra) }));
  return dir;
}

test("Umzug: Bilder als Dateien, Verweise im Projekt, Anfragen getrennt, Kopie der alten Datei", async () => {
  const dir = await oldDir();
  const before = await readFile(path.join(dir, "projects.json"));
  const { projects, enquiries } = await openStorage(dir);
  const p = projects.p1;
  assert.equal(p.scenes[0].image, refOf(1));
  assert.equal(p.scenes[0].thumb, refOf(2));
  assert.equal(p.published.scenes[0].image, refOf(1));
  assert.equal(p.title, oldProject().title);
  assert.equal(p.details, oldProject().details, "Text mit data:-Anfang bleibt Text");
  assert.equal(p.enquiries, undefined);
  assert.equal(enquiries.p1[0].name, "Anna");
  const disk = await readFile(path.join(dir, "projects.json"), "utf8");
  assert.doesNotMatch(disk, /base64,\/9j/);
  assert.doesNotMatch(disk, /Anna/);
  assert.deepEqual(await readFile(path.join(dir, "images", path.basename(refOf(3)))), bytes(3));
  const copies = (await readdir(dir)).filter((n) => n.startsWith("projects.vor-umzug-"));
  assert.equal(copies.length, 1);
  assert.deepEqual(await readFile(path.join(dir, copies[0])), before);
  assert.equal(draftChanged(p), false, "Unveränderter Rundgang gilt nicht als geändert");
  assert.deepEqual(draftChanges(p), []);
  assert.doesNotThrow(() => validate(p));
  await rm(dir, { recursive: true, force: true });
});

test("Umzug: zweiter Lauf ändert nichts", async () => {
  const dir = await oldDir();
  const first = await openStorage(dir);
  const file = path.join(dir, "projects.json");
  const { mtimeMs } = await stat(file);
  const names = await readdir(dir);
  const again = await openStorage(dir);
  assert.deepEqual(again.projects, first.projects);
  assert.deepEqual(again.enquiries, first.enquiries);
  assert.equal((await stat(file)).mtimeMs, mtimeMs);
  assert.deepEqual(await readdir(dir), names);
  await rm(dir, { recursive: true, force: true });
});

test("Umzug: Abbruch nach den Anfragen doppelt nichts, Reste verschwinden", async () => {
  const dir = await oldDir();
  // Zustand nach einem Abbruch: Bilder und Anfragen da, projects.json noch alt.
  await mkdir(path.join(dir, "images"));
  await writeFile(path.join(dir, "images", path.basename(refOf(1))), bytes(1));
  await writeFile(path.join(dir, "images", ".tmp-abgebrochen"), "Rest");
  await writeFile(path.join(dir, "enquiries.json"), JSON.stringify({ p1: oldProject().enquiries }));
  const { enquiries, projects } = await openStorage(dir);
  assert.equal(enquiries.p1.length, 1);
  assert.equal(projects.p1.scenes[0].image, refOf(1));
  assert.ok(!(await readdir(path.join(dir, "images"))).includes(".tmp-abgebrochen"));
  await rm(dir, { recursive: true, force: true });
});

test("Umzug: Fehler lässt den alten Stand unberührt, der Dienst startet nicht halb", { skip: process.getuid?.() === 0 }, async () => {
  const dir = await oldDir();
  const file = path.join(dir, "projects.json");
  const before = await readFile(file);
  await mkdir(path.join(dir, "images"));
  await chmod(path.join(dir, "images"), 0o500);
  const failed = await expectStartFailure({ DATA_DIR: dir });
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /projects\.json bleibt unverändert/);
  assert.deepEqual(await readFile(file), before);
  await chmod(path.join(dir, "images"), 0o700);
  assert.equal((await openStorage(dir)).projects.p1.scenes[0].image, refOf(1));
  await rm(dir, { recursive: true, force: true });
});

test("Umzug: beschädigte Datei bricht ab und bleibt, wie sie ist", async () => {
  const dir = await oldDir({ thumb: undefined });
  const file = path.join(dir, "projects.json");
  await writeFile(file, "{kein json");
  await assert.rejects(openStorage(dir));
  assert.equal(await readFile(file, "utf8"), "{kein json");
  await rm(dir, { recursive: true, force: true });
});

test("Umzug kommt mit Bildern über Blockgrenzen und ohne Bilder klar", async () => {
  const dir = await temp();
  const big = Buffer.concat([bytes(9), Buffer.alloc(3 * 1024 * 1024 + 7, 42)]);
  const url = "data:image/jpeg;base64," + big.toString("base64");
  const file = path.join(dir, "p.json");
  await writeFile(file, JSON.stringify({ a: { image: url, note: "ü→", thumb: null, scenes: [{ image: "" }] } }, null, 1));
  const store = createImageStore(dir);
  await mkdir(store.root);
  let called = 0;
  const { text, count } = await extractEmbeddedImages(file, store, () => called++);
  const parsed = JSON.parse(text);
  assert.equal(count, 1);
  assert.equal(called, 1);
  assert.deepEqual(await readFile(store.fileOf(parsed.a.image)), big);
  assert.equal(parsed.a.note, "ü→");
  assert.equal(parsed.a.scenes[0].image, "");
  await rm(dir, { recursive: true, force: true });
});

test("Neuer Datenordner ohne Altbestand braucht keine Kopie", async () => {
  const dir = await temp();
  assert.deepEqual((await openStorage(dir)).projects, {});
  await writeFile(path.join(dir, "projects.json"), JSON.stringify({ a: { id: "a", title: "T", scenes: [], settings: {} } }));
  assert.equal((await openStorage(dir)).projects.a.title, "T");
  assert.ok(!(await readdir(dir)).some((n) => n.includes("vor-umzug")));
  await rm(dir, { recursive: true, force: true });
});

/** Dienst mit getrennten Ports, angemeldet. */
async function twoPorts(dir, env = {}) {
  const server = await startServer({ DATA_DIR: dir, PORT: undefined, PUBLIC_PORT: "0", ADMIN_PORT: "0", ...env });
  const admin = server.base("admin"),
    open = server.base("public");
  const { headers } = await login(admin);
  const url = (id, rest = "") => admin + "/api/projects/" + id + rest;
  const upload = (id, n, type = "image/jpeg", body = bytes(n)) =>
    fetch(url(id, "/images"), { method: "POST", headers: { ...headers, "Content-Type": type }, body });
  const create = async () => (await fetch(admin + "/api/projects", { method: "POST", headers, body: "{}" })).json();
  const put = (p) => fetch(url(p.id), { method: "PUT", headers, body: JSON.stringify(p) });
  const post = (id, what) => fetch(url(id, what), { method: "POST", headers });
  return { server, admin, open, headers, url, upload, create, put, post };
}

test("Bildupload: eigener Endpunkt, CSRF, nur echte Bilder, inhaltsadressiert", async () => {
  const dir = await temp();
  const s = await twoPorts(dir);
  try {
    const p = await s.create();
    const r = await s.upload(p.id, 1);
    assert.equal(r.status, 201);
    assert.equal((await r.json()).image, refOf(1));
    assert.equal((await (await s.upload(p.id, 1)).json()).image, refOf(1), "gleicher Inhalt, gleiche Datei");
    assert.equal((await readdir(path.join(dir, "images"))).length, 1);
    // ohne CSRF-Token, ohne Anmeldung, vom falschen Port
    const { "X-CSRF-Token": _, ...noToken } = s.headers;
    assert.equal((await fetch(s.url(p.id, "/images"), { method: "POST", headers: { ...noToken, "Content-Type": "image/jpeg" }, body: bytes(2) })).status, 403);
    assert.equal((await fetch(s.url(p.id, "/images"), { method: "POST", headers: { "Content-Type": "image/jpeg", Origin: s.admin }, body: bytes(2) })).status, 401);
    assert.equal((await fetch(s.open + "/api/projects/" + p.id + "/images", { method: "POST", body: bytes(2) })).status, 404);
    // Inhalt und Angabe müssen passen, SVG und Text kommen nicht durch
    assert.equal((await s.upload(p.id, 1, "image/png")).status, 400);
    assert.equal((await s.upload(p.id, 1, "image/svg+xml", "<svg onload=alert(1)>")).status, 400);
    const big = Buffer.concat([bytes(1), Buffer.alloc(24 * 1024 * 1024)]);
    assert.equal((await s.upload(p.id, 1, "image/jpeg", big)).status, 413);
    assert.equal((await fetch(s.url("fehlt", "/images"), { method: "POST", headers: { ...s.headers, "Content-Type": "image/jpeg" }, body: bytes(1) })).status, 404);
    // Verweise müssen auf vorhandene Dateien zeigen
    const missing = await s.put({ ...p, scenes: [{ id: "a", name: "A", image: refOf(77), hotspots: [] }] });
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /Bild fehlt/);
    assert.equal((await s.put({ ...p, scenes: [{ id: "a", name: "A", image: "/bilder/../projects.json", hotspots: [] }] })).status, 400);
    assert.equal((await s.put({ ...p, scenes: [{ id: "a", name: "A", image: refOf(1), hotspots: [] }] })).status, 200);
    const stored = await json(path.join(dir, "projects.json"));
    assert.equal(stored[p.id].scenes[0].image, refOf(1));
  } finally {
    await s.server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Speichern älterer Clients: eingebettete Bilder werden Dateien", async () => {
  const dir = await temp();
  const s = await twoPorts(dir);
  try {
    const p = await s.create();
    const r = await s.put({ ...p, floorplan: dataUrl(5), scenes: [{ id: "a", name: "A", image: dataUrl(6), thumb: dataUrl(7), hotspots: [] }] });
    assert.equal(r.status, 200);
    const saved = await r.json();
    assert.equal(saved.scenes[0].image, refOf(6));
    assert.doesNotMatch(await readFile(path.join(dir, "projects.json"), "utf8"), /base64/);
    const huge = await fetch(s.url(p.id), { method: "PUT", headers: s.headers, body: JSON.stringify({ ...p, details: "x".repeat(9 * 1024 * 1024) }) });
    assert.equal(huge.status, 413);
  } finally {
    await s.server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Öffentlicher Port liefert nur Bilder veröffentlichter Stände", async () => {
  const dir = await temp();
  const s = await twoPorts(dir);
  const pub = (ref) => fetch(s.open + ref);
  const anon = (ref) => fetch(s.admin + ref);
  const authed = (ref) => fetch(s.admin + ref, { headers: s.headers });
  try {
    const p = await s.create();
    for (const n of [1, 2, 3, 4]) await s.upload(p.id, n);
    p.settings.showFloorplan = true;
    p.floorplan = refOf(4);
    p.scenes = [{ id: "a", name: "A", image: refOf(1), thumb: refOf(2), hotspots: [] }];
    await s.put(p);
    // Entwurf: nur nach Anmeldung, öffentlich unbekannt
    assert.equal((await pub(refOf(1))).status, 404);
    assert.equal((await anon(refOf(1))).status, 401);
    const draft = await authed(refOf(1));
    assert.equal(draft.status, 200);
    assert.equal(draft.headers.get("content-type"), "image/jpeg");
    assert.match(draft.headers.get("cache-control"), /private/);
    assert.deepEqual(Buffer.from(await draft.arrayBuffer()), bytes(1));
    // Veröffentlicht: Panorama und Grundriss öffentlich; Vorschaubild gehört nicht zum Stand
    assert.equal((await s.post(p.id, "/publish")).status, 200);
    const seen = await pub(refOf(1));
    assert.equal(seen.status, 200);
    assert.equal(seen.headers.get("x-content-type-options"), "nosniff");
    assert.match(seen.headers.get("cache-control"), /no-cache/);
    assert.equal((await pub(refOf(4))).status, 200);
    assert.equal((await pub(refOf(2))).status, 404);
    assert.equal((await anon(refOf(1))).status, 200, "Veröffentlichtes auch auf der Verwaltungsadresse");
    const head = await fetch(s.open + refOf(1), { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(bytes(1).length));
    const etag = seen.headers.get("etag");
    assert.equal((await fetch(s.open + refOf(1), { headers: { "If-None-Match": etag } })).status, 304);
    // Entwurf weicht ab: neues Bild bleibt privat, altes öffentlich
    p.scenes[0].image = refOf(3);
    await s.put(p);
    assert.equal((await pub(refOf(3))).status, 404);
    assert.equal((await pub(refOf(1))).status, 200);
    // Nur das Schreiben ist Verwaltung
    for (const bad of ["/bilder/x.jpg", "/bilder/" + "a".repeat(64) + ".gif", "/bilder/..%2Fprojects.json", "/bilder/" + "a".repeat(64) + ".jpg"])
      assert.equal((await pub(bad)).status, 404, bad);
    assert.equal((await fetch(s.open + refOf(1), { method: "POST" })).status, 404);
    // Zurückgenommen: sofort 404 (auch bei Rückfrage mit ETag), Datei bleibt für den Entwurf
    assert.equal((await s.post(p.id, "/unpublish")).status, 200);
    assert.equal((await pub(refOf(1))).status, 404);
    assert.equal((await fetch(s.open + refOf(1), { headers: { "If-None-Match": etag } })).status, 404);
    assert.equal((await authed(refOf(3))).status, 200);
    assert.equal((await authed(refOf(1))).status, 200, "Ersetztes Bild bleibt für Rückgängig");
    // Papierkorb: veröffentlicht, gelöscht, wiederhergestellt
    p.scenes[0].image = refOf(1);
    await s.put(p);
    await s.post(p.id, "/publish");
    assert.equal((await pub(refOf(1))).status, 200);
    await fetch(s.url(p.id), { method: "DELETE", headers: s.headers });
    assert.equal((await pub(refOf(1))).status, 404);
    assert.equal((await fetch(s.open + "/api/public/" + p.publicId)).status, 404);
    assert.equal((await authed(refOf(1))).status, 200, "Papierkorb behält die Bilder");
    assert.equal((await fetch(s.url(p.id, "/preview"), { headers: s.headers })).status, 200);
    await s.post(p.id, "/restore");
    assert.equal((await pub(refOf(1))).status, 404, "Wiederhergestellt ist Entwurf");
    assert.equal((await authed(refOf(1))).status, 200);
  } finally {
    await s.server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Gemeinsamer Port: Entwurfsbilder nur angemeldet", async () => {
  const dir = await temp();
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    const { image } = await (await fetch(base + "/api/projects/" + p.id + "/images", { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg" }, body: bytes(1) })).json();
    assert.equal((await fetch(base + image)).status, 401);
    assert.equal((await fetch(base + image, { headers })).status, 200);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Anfragen liegen getrennt und überleben Neustart und Speichern", async () => {
  const dir = await temp();
  let s = await twoPorts(dir);
  try {
    const p = await s.create();
    await s.upload(p.id, 1);
    p.settings.enquiriesEnabled = true;
    p.scenes = [{ id: "a", name: "A", image: refOf(1), hotspots: [] }];
    await s.put(p);
    await s.post(p.id, "/publish");
    const r = await fetch(s.open + "/api/public/" + p.publicId + "/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Anna", email: "a@example.test", message: "Hallo", consent: true }),
    });
    assert.equal(r.status, 201);
    assert.doesNotMatch(await readFile(path.join(dir, "projects.json"), "utf8"), /Anna/);
    assert.equal((await json(path.join(dir, "enquiries.json")))[p.id][0].name, "Anna");
    assert.equal((await s.put({ ...p, enquiries: [] })).status, 200);
    await s.server.stop();
    s = await twoPorts(dir);
    const loaded = await (await fetch(s.url(p.id), { headers: s.headers })).json();
    assert.equal(loaded.enquiries.length, 1, "Client kann Anfragen nicht überschreiben");
    assert.doesNotMatch(await (await fetch(s.open + "/api/public/" + p.publicId)).text(), /Anna/);
  } finally {
    await s.server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Migrierter Bestand im Dienst: öffentlich sichtbar, Entwurfsvorschau nicht, erneut veröffentlichen", async () => {
  const dir = await oldDir();
  const s = await twoPorts(dir);
  try {
    const open = await (await fetch(s.open + "/api/public/oeffentlich-1")).json();
    assert.equal(open.scenes[0].image, refOf(1));
    assert.equal((await fetch(s.open + refOf(1))).status, 200);
    assert.equal((await fetch(s.open + refOf(2))).status, 404, "Vorschaubild des Entwurfs bleibt privat");
    const list = await (await fetch(s.admin + "/api/projects", { headers: s.headers })).json();
    assert.equal(list[0].draftChanged, false);
    assert.equal((await s.post("p1", "/publish")).status, 200);
    const loaded = await (await fetch(s.url("p1"), { headers: s.headers })).json();
    assert.equal(loaded.enquiries[0].name, "Anna");
    assert.equal(s.server.logs.filter((l) => l.event === "data_migrated").length, 1);
  } finally {
    await s.server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Prüfung zählt Waisen und fehlende Dateien, löscht aber nichts", async () => {
  const dir = await temp();
  const { images } = await openStorage(dir);
  const keep = await images.put(bytes(1)),
    orphan = await images.put(bytes(2));
  const projects = { a: { scenes: [{ image: keep, thumb: refOf(9) }] } };
  const report = await auditImages(images, projects);
  assert.equal(report.orphans, 1);
  assert.equal(report.missing, 1);
  assert.ok(await images.has(orphan));
  await rm(dir, { recursive: true, force: true });
});
