// Review-Funde zu PR #18.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { draftChanged, publicSnapshot, validate } from "../domain.mjs";
import { addFloor, addRoom, applyAssignment, draftChanges, MAX_FLOORS, MAX_ROOMS, saveFailure } from "../public/project-state.js";
import { openStorage, writeAtomic } from "../storage.mjs";
import { expectStartFailure, login, startServer } from "./helpers.mjs";

const bytes = (n) => Buffer.from([255, 216, 255, n, 0, 16, 74, 70, 73, 70]);
const dataUrl = (n) => "data:image/jpeg;base64," + bytes(n).toString("base64");
const refOf = (n) => `/bilder/${createHash("sha256").update(bytes(n)).digest("hex")}.jpg`;
const temp = () => mkdtemp(path.join(os.tmpdir(), "helios-review18-"));
const write = (dir, value) => writeFile(path.join(dir, "projects.json"), JSON.stringify(value));

test("Fund 1: Veröffentlicht ohne Grundriss gilt nicht als geändert", async () => {
  const scenes = [{ id: "a", name: "A", image: refOf(1), hotspots: [] }];
  const settings = { showFloorplan: true };
  // Das alte publicSnapshot schrieb floorplan: undefined, der Schlüssel fehlt also in der Datei.
  const { floors, ...published } = publicSnapshot({ title: "T", settings, scenes });
  const stored = { title: "T", settings, scenes, published: JSON.parse(JSON.stringify(published)) };
  assert.equal(stored.published.floors, undefined);
  assert.equal(draftChanged(structuredClone(stored)), false, "ohne floors im Entwurf");
  assert.equal(draftChanged({ ...structuredClone(stored), floors: [] }), false, "Editor speichert floors: []");
  assert.deepEqual(draftChanges({ ...stored, floors: [] }), []);
  // Ein echter Grundriss bleibt eine Änderung.
  const floor = { id: "eg", name: "EG", image: refOf(2) };
  assert.equal(draftChanged({ ...structuredClone(stored), floors: [floor] }), true);
  assert.deepEqual(draftChanges({ ...stored, floors: [floor] }), ["Grundriss hinzugefügt"]);
  // Schon umgezogene Daten: Datei ohne floorplan und ohne floors wird nicht angefasst.
  const dir = await temp();
  await write(dir, { p: { id: "p", ...stored } });
  const { projects } = await openStorage(dir);
  assert.equal(draftChanged(projects.p), false);
  await rm(dir, { recursive: true, force: true });
});

test("Fund 2: Base64 ohne Padding zieht um", async () => {
  const dir = await temp();
  const bare = dataUrl(1).replace(/=+$/, "");
  assert.notEqual(bare, dataUrl(1));
  await write(dir, { p: { id: "p", title: "T", settings: {}, scenes: [{ id: "a", name: "A", image: bare, hotspots: [] }] } });
  const { projects } = await openStorage(dir);
  assert.equal(projects.p.scenes[0].image, refOf(1));
  assert.deepEqual(await readFile(path.join(dir, "images", path.basename(refOf(1)))), bytes(1));
  await rm(dir, { recursive: true, force: true });
});

test("Fund 2: Defektes Bild stoppt den Umzug nicht, Rundgang lädt ohne das Bild", async () => {
  const dir = await temp();
  const bad = "data:image/jpeg;base64,kaputt!";
  const wrongKind = "data:image/jpeg;base64," + Buffer.from("kein Bild").toString("base64");
  const odd = "data:image/gif;base64,R0lGODlh";
  const scene = (id, image, extra) => ({ id, name: id, image, hotspots: [], ...extra });
  const old = {
    p: {
      id: "p",
      title: "Mit defektem Bild",
      settings: { showFloorplan: true },
      floorplan: bad,
      scenes: [scene("gut", dataUrl(1), { thumb: wrongKind, plan: { x: 0.1, y: 0.1 } }), scene("schlecht", bad), scene("gif", odd)],
      enquiries: [{ id: "q", name: "Anna" }],
      published: {
        title: "Mit defektem Bild",
        scenes: [scene("gut", dataUrl(1)), scene("schlecht", bad)],
        settings: { showFloorplan: true },
        floorplan: bad,
      },
    },
    trash: { id: "trash", title: "Papierkorb", settings: {}, deletedAt: "2026-11-01T00:00:00.000Z", scenes: [scene("x", wrongKind)] },
  };
  await write(dir, old);
  const raw = await readFile(path.join(dir, "projects.json"));
  const logged = [];
  const { projects, enquiries } = await openStorage(dir, { log: (event, fields) => logged.push({ event, ...fields }) });
  const p = projects.p;
  assert.equal(p.scenes[0].image, refOf(1));
  assert.equal(p.scenes[0].thumb, undefined);
  assert.equal(p.scenes[1].image, undefined);
  assert.equal(p.scenes[2].image, undefined);
  assert.equal(p.floors[0].image, undefined, "Geschoss bleibt, Standort behält die Position");
  assert.equal(p.scenes[0].floorId, "eg");
  assert.equal(p.published.scenes[1].image, undefined);
  assert.deepEqual(p.published.floors, []);
  assert.equal(projects.trash.scenes[0].image, undefined);
  assert.equal(enquiries.p[0].name, "Anna");
  assert.doesNotThrow(() => validate(p));
  assert.doesNotThrow(() => validate(projects.trash));
  assert.doesNotThrow(() => validate(p.published));
  assert.equal(draftChanged(structuredClone(p)), true, "Standort gif fehlt im Stand; das ist eine echte Abweichung");
  // Log: nur Kennungen
  const unread = logged.filter((l) => l.event === "unreadable_field");
  assert.deepEqual(
    unread.map((l) => [l.project, l.stand, l.scene ?? l.floor, l.field]).sort(),
    [
      ["p", "entwurf", "eg", "image"],
      ["p", "entwurf", "gif", "image"],
      ["p", "entwurf", "gut", "thumb"],
      ["p", "entwurf", "schlecht", "image"],
      ["p", "veroeffentlicht", "eg", "image"],
      ["p", "veroeffentlicht", "schlecht", "image"],
      ["trash", "entwurf", "x", "image"],
    ].sort(),
  );
  assert.doesNotMatch(JSON.stringify(logged), /kaputt|R0lGOD/);
  // Inhalt bleibt in der Kopie, die neue Datei hat ihn nicht
  const copy = (await readdir(dir)).find((n) => n.startsWith("projects.vor-umzug-"));
  assert.deepEqual(await readFile(path.join(dir, copy)), raw);
  assert.doesNotMatch(await readFile(path.join(dir, "projects.json"), "utf8"), /kaputt|data:/);
  // Zweiter Start: nichts mehr zu tun
  logged.length = 0;
  await openStorage(dir, { log: (event, fields) => logged.push({ event, ...fields }) });
  assert.deepEqual(logged, []);
  await rm(dir, { recursive: true, force: true });
});

test("Fund 2: Dienst startet mit defektem Bild, Rundgang bleibt bearbeitbar", async () => {
  const dir = await temp();
  await write(dir, { p: { id: "p", publicId: "o", title: "T", settings: {}, scenes: [{ id: "a", name: "A", image: "data:image/jpeg;base64,kaputt!", hotspots: [] }] } });
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const p = await (await fetch(base + "/api/projects/p", { headers })).json();
    assert.equal((await fetch(base + "/api/projects/p", { method: "PUT", headers, body: JSON.stringify(p) })).status, 200);
    assert.deepEqual(
      server.logs.filter((l) => l.event === "unreadable_field").map(({ project, scene, field, stand }) => ({ project, scene, field, stand })),
      [{ project: "p", scene: "a", field: "image", stand: "entwurf" }],
    );
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Fund 3: Leere projects.json startet nicht still ohne Rundgänge", async () => {
  const dir = await temp();
  for (const content of ["", " \n"]) {
    await writeFile(path.join(dir, "projects.json"), content);
    await assert.rejects(openStorage(dir), /leer/);
    const failed = await expectStartFailure({ DATA_DIR: dir });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /leer/);
    assert.equal(await readFile(path.join(dir, "projects.json"), "utf8"), content);
  }
  await rm(dir, { recursive: true, force: true });
});

test("Fund 5: writeAtomic räumt die temporäre Datei bei Fehler weg", async () => {
  const dir = await temp();
  const target = path.join(dir, "ziel");
  await mkdir(target);
  await writeFile(path.join(target, "inhalt"), "x"); // rename auf ein Verzeichnis scheitert
  await assert.rejects(writeAtomic(target, "neu"));
  assert.deepEqual(await readdir(dir), ["ziel"]);
  await writeAtomic(path.join(dir, "datei"), "neu");
  assert.deepEqual((await readdir(dir)).sort(), ["datei", "ziel"]);
  await rm(dir, { recursive: true, force: true });
});

/** Sendet einen großen Körper in Stücken; liefert Status und Text, ein Abbruch ist ein Fehler. */
function bigPut(base, route, headers, size) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, method: "PUT", path: route, headers: { ...headers, "Content-Length": size } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.once("error", reject);
    const chunk = Buffer.alloc(1024 * 1024, 32);
    let sent = 0;
    const next = () => {
      if (req.destroyed) return;
      if (sent >= size) return req.end();
      const part = chunk.subarray(0, Math.min(chunk.length, size - sent));
      sent += part.length;
      req.write(part, () => setTimeout(next, 5));
    };
    next();
  });
}

test("Fund 6: Zu großer Entwurf bekommt 413 mit Hinweis statt Verbindungsabbruch", async () => {
  const dir = await temp();
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    const r = await bigPut(base, "/api/projects/" + p.id, headers, 30 * 1024 * 1024);
    assert.equal(r.status, 413);
    assert.match(JSON.parse(r.text).error, /neu laden/);
    // Andere Grenzen bleiben bei der knappen Meldung
    const small = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "x".repeat(5000) });
    assert.equal(small.status, 413);
    assert.doesNotMatch((await small.json()).error, /neu laden/);
    assert.equal((await fetch(base + "/health")).status, 200);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Fund 6: 413 führt zum Neuladen und nicht zu einem neuen Versuch", () => {
  const failed = saveFailure(Object.assign(Error("Anfrage fehlgeschlagen."), { status: 413 }));
  assert.equal(failed.retry, false);
  assert.match(failed.text, /neu laden/);
  assert.doesNotMatch(failed.text, /bleiben in diesem Fenster/);
  assert.equal(saveFailure(Error("Netz")).retry, true);
  assert.equal(saveFailure(Object.assign(Error("x"), { status: 503 })).retry, true);
  assert.equal(saveFailure(Object.assign(Error("Ungültig."), { status: 400 })).retry, false);
});

test("Fund 7: Obergrenzen gelten auch beim Anlegen", () => {
  const p = { rooms: [], floors: [] };
  for (let i = 0; i < MAX_ROOMS; i++) assert.ok(addRoom(p, "r" + i));
  assert.equal(addRoom(p, "zu-viel"), null);
  assert.equal(p.rooms.length, MAX_ROOMS);
  for (let i = 0; i < MAX_FLOORS; i++) assert.ok(addFloor(p, "f" + i));
  assert.equal(addFloor(p, "zu-viel"), null);
  assert.equal(p.floors.length, MAX_FLOORS);
  assert.ok(validate({ title: "T", settings: {}, scenes: [], ...p }), "Was der Client anlegt, nimmt der Server an");
});

test("Fund 8: KI-Vorschlag wechselt das Geschoss nicht still", () => {
  const project = () => ({
    floors: [{ id: "eg", name: "Erdgeschoss", image: "/a" }, { id: "og", name: "Obergeschoss", image: "/b" }],
    scenes: [
      { id: "fremd", name: "Alt", plan: { x: 0.1, y: 0.2 }, planSource: "manual", floorId: "og", calib: { offset: 12 } },
      { id: "hier", name: "Alt", plan: { x: 0.3, y: 0.3 }, planSource: "manual", floorId: "eg", calib: { offset: 7 } },
      { id: "frei", name: "Alt" },
      { id: "erstes", name: "Alt", plan: { x: 0.4, y: 0.4 } },
    ],
  });
  const item = { name: "Küche", roomId: null, roomName: "Küche", floorId: "eg", x: 0.8, y: 0.7, confidence: 0.6, reason: "Test" };
  const meta = { model: "m", createdAt: "2026-11-06T00:00:00.000Z" };
  const p = project();
  const [fremd, hier, frei, erstes] = p.scenes;
  // Nur Name und Raum lässt Position, Geschoss und Kalibrierung unberührt.
  assert.equal(applyAssignment(p, fremd, item, "name", meta), "name");
  assert.equal(fremd.name, "Küche", "Name wird übernommen");
  assert.deepEqual(fremd.plan, { x: 0.1, y: 0.2 });
  assert.equal(fremd.floorId, "og");
  assert.equal(fremd.planSource, "manual");
  assert.deepEqual(fremd.calib, { offset: 12 });
  // Übernehmen zieht um; die Kalibrierung des alten Grundrisses entfällt.
  assert.equal(applyAssignment(p, fremd, item, "all", meta), "accepted");
  assert.deepEqual(fremd.plan, { x: 0.8, y: 0.7 });
  assert.equal(fremd.floorId, "eg");
  assert.equal(fremd.calib, undefined);
  assert.equal(fremd.aiAssignment.confidence, 0.6);
  assert.equal(applyAssignment(p, hier, item, "all", meta), "accepted");
  assert.deepEqual(hier.plan, { x: 0.8, y: 0.7 });
  assert.equal(hier.planSource, "ai");
  assert.deepEqual(hier.calib, { offset: 7 }, "Gleicher Grundriss, die Ausrichtung gilt weiter");
  assert.equal(applyAssignment(p, frei, item, "all", meta), "accepted");
  assert.equal(frei.floorId, "eg");
  assert.equal(applyAssignment(p, erstes, item, "all", meta), "accepted", "ohne floorId gehört der Standort zum ersten Geschoss");
  const q = project();
  assert.equal(applyAssignment(q, q.scenes[2], { ...item, x: null, y: null }, "all", meta), "name", "ohne Position nur Name");
});
