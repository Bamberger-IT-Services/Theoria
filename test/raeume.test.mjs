// Räume, Geschosse, Kalibrierung (Issue #7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftChanged, draftFields, migrateFloorplan, migrateProject, publicSnapshot, validate } from "../domain.mjs";
import {
  addFloor,
  addRoom,
  draftChanges,
  draftPayload,
  publicView,
  publishWarnings,
  removeFloor,
  removeRoom,
  restoreFloor,
  restoreRoom,
} from "../public/project-state.js";
import { calibrationOffset, conePath, draftView, floorIdOf, offsetOf, sceneGroups, viewCone, whereIs } from "../public/tour-logic.js";
import { openStorage } from "../storage.mjs";
import { login, startServer } from "./helpers.mjs";

const ref = (n) => `/bilder/${String(n).repeat(64).slice(0, 64)}.jpg`;
const project = (extra = {}) => ({
  title: "Wohnung",
  settings: { showFloorplan: true },
  rooms: [
    { id: "r1", name: "Wohnen", area: "24 m²", source: "manual" },
    { id: "r2", name: "Küche", source: "ai" },
    { id: "r3", name: "Leer" },
  ],
  floors: [
    { id: "eg", name: "Erdgeschoss", short: "EG", image: ref(1) },
    { id: "og", name: "Obergeschoss", short: "OG", image: ref(2), calib: { offset: 30 } },
    { id: "dg", name: "Dachgeschoss", short: "DG", image: null },
  ],
  scenes: [
    { id: "a", name: "Wohnen · Fenster", image: ref(3), roomId: "r1", floorId: "eg", plan: { x: 0.2, y: 0.2 }, planSource: "manual", calib: { offset: -45 }, hotspots: [] },
    { id: "b", name: "Wohnen · Tür", image: ref(4), roomId: "r1", floorId: "og", plan: { x: 0.5, y: 0.5 }, planSource: "ai", hotspots: [] },
    { id: "c", name: "Küche", image: ref(5), roomId: "r2", hotspots: [] },
  ],
  ...extra,
});

test("Neue Felder sind optional und werden geprüft", () => {
  assert.ok(validate(project()));
  assert.ok(validate({ title: "T", settings: {}, scenes: [] }), "Alter Aufbau bleibt gültig");
  const bad = (fn, message) => {
    const p = project();
    fn(p);
    assert.throws(() => validate(p), message);
  };
  bad((p) => (p.rooms = "x"), /Raumliste/);
  bad((p) => (p.rooms = Array(101).fill(0).map((_, i) => ({ id: "r" + i, name: "R" }))), /Raumliste/);
  bad((p) => (p.rooms[0].name = " "), /Raum/);
  bad((p) => (p.rooms[0].name = "x".repeat(151)), /Raum/);
  bad((p) => (p.rooms[0].area = 12), /Raum/);
  bad((p) => (p.rooms[0].area = "x".repeat(51)), /Raum/);
  bad((p) => (p.rooms[0].source = "manuell"), /Raum/);
  bad((p) => (p.rooms[1].id = "r1"), /eindeutig/);
  bad((p) => (p.floors = {}), /Geschossliste/);
  bad((p) => (p.floors[0].name = ""), /Geschoss/);
  bad((p) => (p.floors[0].short = "zu lang!"), /Geschoss/);
  bad((p) => (p.floors[1].id = "eg"), /eindeutig/);
  bad((p) => (p.floors[0].image = "https://example.invalid/a.jpg"), /eingebettete/);
  bad((p) => (p.floors[0].calib = { offset: "1" }), /Ausrichtung/);
  bad((p) => (p.floors[0].calib = { offset: 361 }), /Ausrichtung/);
  bad((p) => (p.scenes[0].roomId = "fehlt"), /Raum fehlt/);
  bad((p) => (p.scenes[0].floorId = "fehlt"), /Geschoss fehlt/);
  bad((p) => (p.scenes[0].calib = {}), /Ausrichtung/);
  bad((p) => (p.scenes[0].calib = null), /Ausrichtung/);
  bad((p) => (p.scenes[0].planSource = "geraten"), /Herkunft/);
  assert.deepEqual(Object.keys(draftFields({ title: "T", rooms: [], floors: [], floorplan: "x" })).sort(), ["floors", "rooms", "title"]);
  const payload = draftPayload({ ...project(), published: {} });
  assert.equal(payload.rooms.length, 3);
  assert.equal(payload.floors.length, 3);
});

test("Migration: floorplan wird Erdgeschoss, Stand bleibt vergleichbar", () => {
  const floorplan = ref(1);
  const old = {
    title: "Alt",
    settings: { showFloorplan: true },
    floorplan,
    scenes: [
      { id: "a", name: "A", image: ref(2), plan: { x: 0.1, y: 0.2 }, hotspots: [] },
      { id: "b", name: "B", image: ref(3), hotspots: [] },
    ],
  };
  const published = {
    title: "Alt",
    scenes: [
      { id: "a", name: "A", image: ref(2), plan: { x: 0.1, y: 0.2 }, hotspots: [] },
      { id: "b", name: "B", image: ref(3), hotspots: [] },
    ],
    settings: { enquiriesEnabled: false, showDetails: false, showAddress: false, showFloorplan: true },
    floorplan,
    details: null,
    address: null,
    publishedAt: "2026-11-01T00:00:00.000Z",
  };
  const p = migrateProject({ ...old, published });
  assert.equal(p.floorplan, undefined);
  assert.deepEqual(p.floors, [{ id: "eg", name: "Erdgeschoss", short: "EG", image: floorplan }]);
  assert.equal(p.scenes[0].floorId, "eg");
  assert.equal(p.scenes[1].floorId, undefined, "Nicht platziert: kein Geschoss");
  assert.equal(p.published.floorplan, undefined);
  assert.equal(p.published.floors[0].id, "eg");
  assert.equal(draftChanged(p), false);
  assert.deepEqual(draftChanges(p), []);
  assert.ok(validate(p));
  // Ohne Grundriss
  const none = migrateProject({ ...old, floorplan: null, published: { ...published, floorplan: null, settings: { ...published.settings } } });
  assert.deepEqual(none.floors, []);
  assert.equal(none.scenes[0].floorId, undefined);
  // Ein Grundriss, der nur noch im veröffentlichten Stand existiert, bleibt als Änderung sichtbar.
  const removed = migrateProject({ ...old, floorplan: null, published });
  assert.deepEqual(draftChanges(removed).filter((t) => t.includes("Grundriss entfernt")), ["Grundriss entfernt"]);
  // Neuer Stand bleibt, wie er ist; floors gewinnt gegen ein mitgesendetes floorplan.
  const fresh = project();
  assert.equal(migrateFloorplan(fresh), fresh);
  assert.equal(migrateFloorplan({ ...fresh, floorplan: ref(9) }).floors.length, 3);
});

test("Öffentlicher Stand: Räume in Benutzung, Geschosse mit Bild, Kalibrierung; nichts Internes", () => {
  const p = project();
  const s = publicSnapshot(p);
  assert.deepEqual(s, structuredClone(publicView(p)));
  assert.deepEqual(s.rooms, [{ id: "r1", name: "Wohnen" }, { id: "r2", name: "Küche" }]);
  assert.deepEqual(s.floors.map((f) => f.id), ["eg", "og"], "Geschoss ohne Bild fehlt");
  assert.deepEqual(s.floors[1].calib, { offset: 30 });
  assert.deepEqual(s.scenes[0].calib, { offset: -45 });
  assert.equal(s.scenes[0].roomId, "r1");
  assert.equal(s.scenes[0].floorId, "eg");
  assert.equal(s.scenes[2].floorId, undefined);
  assert.equal(JSON.stringify(s).includes("24 m²"), false, "Fläche bleibt intern");
  assert.equal(JSON.stringify(s).includes("planSource"), false);
  // Ohne Freigabe: kein Grundriss, keine Position, keine Ausrichtung; Räume bleiben.
  const hidden = publicSnapshot(project({ settings: { showFloorplan: false } }));
  assert.deepEqual(hidden.floors, []);
  assert.equal(hidden.scenes[0].plan, undefined);
  assert.equal(hidden.scenes[0].floorId, undefined);
  assert.equal(hidden.scenes[0].calib, undefined);
  assert.equal(hidden.rooms.length, 2);
  assert.equal(publicSnapshot({ title: "T", settings: {}, scenes: [] }).rooms, undefined);
  assert.deepEqual(draftView(project({ settings: { showFloorplan: false } })).floors, []);
  assert.deepEqual(draftView(p).floors.map((f) => f.id), ["eg", "og"]);
});

test("Änderungsliste kennt Räume, Geschosse und Ausrichtung und stimmt mit dem Fingerabdruck überein", () => {
  const published = () => ({ ...publicSnapshot(project()), publishedAt: "2026-11-01T00:00:00.000Z" });
  const cases = [
    [(p) => (p.rooms[0].name = "Wohnzimmer"), "Raum umbenannt: Wohnen → Wohnzimmer"],
    [(p) => (p.scenes[2].roomId = "r1"), "Raum geändert: Küche"],
    [(p) => delete p.scenes[2].roomId, "Raum geändert: Küche"],
    [(p) => p.rooms.reverse(), "Reihenfolge der Räume geändert"],
    [(p) => (p.floors[0].image = ref(7)), "Grundriss ersetzt: Erdgeschoss"],
    [(p) => (p.floors[0].name = "EG links"), "Geschoss umbenannt: Erdgeschoss → EG links"],
    [(p) => (p.floors[0].short = "E"), "Kürzel geändert: Erdgeschoss"],
    [(p) => (p.floors[2].image = ref(8)), "Geschoss hinzugefügt: Dachgeschoss"],
    [(p) => (p.floors[1].image = null), "Geschoss entfernt: Obergeschoss"],
    [(p) => (p.floors[1].calib = { offset: 31 }), "Ausrichtung geändert: Obergeschoss"],
    [(p) => (p.scenes[0].calib = { offset: 10 }), "Ausrichtung geändert: Wohnen · Fenster"],
    [(p) => (p.scenes[0].floorId = "og"), "Position im Grundriss geändert: Wohnen · Fenster"],
    [(p) => p.floors.reverse(), "Reihenfolge der Geschosse geändert"],
  ];
  for (const [edit, text] of cases) {
    const p = project({ published: published() });
    edit(p);
    assert.ok(draftChanges(p).includes(text), `${text}: ${draftChanges(p)}`);
    assert.equal(draftChanged(p), true, text);
  }
  // Was Besucher nicht sehen, ist keine Änderung.
  for (const edit of [
    (p) => (p.rooms[0].area = "30 m²"),
    (p) => (p.rooms[2].name = "Anderer Name"),
    (p) => p.rooms.push({ id: "r9", name: "Noch leer" }),
    (p) => (p.scenes[1].planSource = "manual"),
    (p) => (p.scenes[0].thumb = ref(9)),
  ]) {
    const p = project({ published: published() });
    edit(p);
    assert.deepEqual(draftChanges(p), []);
    assert.equal(draftChanged(p), false);
  }
  // Einzelnes Geschoss: Texte wie vor den Geschossen
  const one = (fn) => {
    const p = { ...project(), floors: [project().floors[0]] };
    p.scenes = p.scenes.map(({ floorId, ...s }) => s);
    p.published = publicSnapshot(p);
    fn(p);
    return draftChanges(p);
  };
  assert.deepEqual(one((p) => (p.floors[0].image = ref(7))), ["Grundriss ersetzt"]);
  assert.ok(one((p) => (p.floors = [])).includes("Grundriss entfernt"));
});

test("Räume: anlegen, löschen, Rückgängig", () => {
  const p = project();
  const room = addRoom(p, "neu");
  assert.deepEqual(room, { id: "neu", name: "Neuer Raum 4", source: "manual" });
  assert.equal(addRoom({}, "x").name, "Neuer Raum 1");
  const second = addRoom(p, "neu2");
  second.name = "Neuer Raum 6";
  assert.equal(addRoom(p, "neu3").name, "Neuer Raum 7", "kein doppelter Name");
  const record = removeRoom(p, "r1");
  assert.ok(!p.rooms.some((r) => r.id === "r1"));
  assert.equal(p.scenes[0].roomId, undefined);
  assert.equal(p.scenes.length, 3, "Standorte bleiben");
  assert.ok(validate(p));
  p.scenes[1].roomId = "r2"; // inzwischen anders zugeordnet
  restoreRoom(p, record);
  assert.equal(p.rooms[0].id, "r1");
  assert.equal(p.scenes[0].roomId, "r1");
  assert.equal(p.scenes[1].roomId, "r2");
});

test("Geschosse: anlegen, löschen, Rückgängig", () => {
  const p = project();
  assert.deepEqual(addFloor(p, "ug"), { id: "ug", name: "2. Obergeschoss", short: "2. OG", image: null });
  assert.equal(addFloor({}, "a").name, "Erdgeschoss");
  const record = removeFloor(p, "og");
  assert.ok(!p.floors.some((f) => f.id === "og"));
  const b = p.scenes[1];
  assert.equal(b.plan, undefined);
  assert.equal(b.planSource, undefined);
  assert.equal(b.floorId, undefined);
  assert.equal(p.scenes[0].plan.x, 0.2, "Andere Geschosse bleiben");
  assert.ok(validate(p));
  restoreFloor(p, record);
  assert.equal(p.floors[1].id, "og");
  assert.deepEqual(b.plan, { x: 0.5, y: 0.5 });
  assert.equal(b.planSource, "ai");
  assert.equal(b.floorId, "og");
  // Standort ohne floorId gehört zum ersten Geschoss, auch wenn das erste wegfällt.
  const q = project();
  delete q.scenes[0].floorId;
  q.scenes.push({ id: "d", name: "D", image: ref(6), plan: { x: 0, y: 0 }, hotspots: [] });
  const removed = removeFloor(q, "og");
  assert.equal(removed.scenes.length, 1);
  assert.equal(floorIdOf(q, q.scenes[0]), "eg");
  const r = project();
  delete r.scenes[0].floorId;
  r.scenes[1].floorId = "og";
  removeFloor(r, "eg");
  assert.equal(r.scenes[0].plan, undefined, "gehörte zum ersten Geschoss");
  assert.equal(r.scenes[1].plan.x, 0.5);
  // Neu platziert während des Rückgängig-Fensters: bleibt
  const t = project();
  const undo = removeFloor(t, "og");
  t.scenes[1].plan = { x: 0.9, y: 0.9 };
  t.scenes[1].floorId = "eg";
  restoreFloor(t, undo);
  assert.equal(t.scenes[1].plan.x, 0.9);
  assert.equal(t.scenes[1].floorId, "eg");
});

test("Kalibrierung: Versatz, Kegel nur wenn gesetzt, Geschosswert als Ersatz", () => {
  // Landmarke genau rechts vom Standort, im Panorama bei 30°: Blick 30° zeigt im Plan nach rechts (0°).
  assert.equal(calibrationOffset({ x: 0.5, y: 0.5 }, { x: 0.8, y: 0.5 }, 1, 30), -30);
  // Landmarke unten: 90°
  assert.equal(calibrationOffset({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.9 }, 1, 0), 90);
  // Seitenverhältnis: gleiche Anteile, doppelt so breites Bild ergeben einen flacheren Winkel.
  assert.ok(Math.abs(calibrationOffset({ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, 2, 0) - 26.565) < 0.01);
  // Bereich -180 bis 180
  assert.equal(calibrationOffset({ x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }, 1, -170), -10);
  const p = project();
  const [a, b, c] = p.scenes;
  const view = { yaw: 90, hfov: 100 };
  assert.equal(offsetOf(p, a), -45);
  assert.equal(offsetOf(p, b), 30, "Geschoss als Ersatz");
  assert.equal(offsetOf(p, c), null);
  assert.deepEqual(viewCone(p, a, view), { x: 0.2, y: 0.2, angle: 45, spread: 100 });
  assert.equal(viewCone(p, c, view), null);
  assert.equal(viewCone({ scenes: [] }, { plan: { x: 0, y: 0 } }, view), null, "Ohne Kalibrierung kein Kegel");
  assert.equal(viewCone(p, a, null), null);
  assert.equal(viewCone(p, { ...a, plan: undefined }, view), null);
  assert.equal(conePath(80, 50), "M0 0 L38.3 -32.1 A50 50 0 0 1 38.3 32.1 Z");
  assert.equal(conePath(10, 50), conePath(40, 50), "Mindestbreite 40°");
  assert.equal(conePath(170, 50), conePath(120, 50), "Höchstbreite 120°");
  // Ohne floorId: erstes Geschoss, ohne Geschosse null
  assert.equal(floorIdOf(p, { id: "x" }), "eg");
  assert.equal(floorIdOf({ scenes: [] }, { id: "x" }), null);
});

test("Besucher: Gruppen nach Raum, Überschrift mit Ansichten", () => {
  const p = project();
  assert.deepEqual(sceneGroups(publicSnapshot(p)).map((g) => [g.name, g.scenes.length]), [["Wohnen", 2], ["Küche", 1]]);
  assert.deepEqual(whereIs(p, p.scenes[1]), { title: "Wohnen", sub: "Wohnen · Tür · Ansicht 2 von 2" });
  assert.deepEqual(whereIs(p, p.scenes[2]), { title: "Küche", sub: "" });
  assert.deepEqual(whereIs({ title: "T", scenes: [] }, { name: "Flur" }), { title: "Flur", sub: "" });
  assert.deepEqual(whereIs({ title: "T", scenes: [] }, undefined), { title: "T", sub: "" });
});

test("Hinweis vor dem Veröffentlichen zählt alle Geschosse", () => {
  assert.ok(publishWarnings(project()).some((w) => /nicht im Grundriss/.test(w)));
  assert.ok(!publishWarnings(project({ floors: [] })).some((w) => /nicht im Grundriss/.test(w)));
  assert.ok(!publishWarnings(project({ floors: undefined })).some((w) => /nicht im Grundriss/.test(w)));
});

const jpeg = (n) => Buffer.from([255, 216, 255, n, 0, 16, 74, 70, 73, 70]);
const hashRef = (n) => `/bilder/${createHash("sha256").update(jpeg(n)).digest("hex")}.jpg`;

test("Dienst: Felder überleben Speichern, Veröffentlichen und Neustart; Grundriss je Geschoss öffentlich", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-raeume-"));
  let server = await startServer({ DATA_DIR: dir });
  try {
    let base = server.base("combined");
    let { headers } = await login(base);
    const created = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    for (const n of [1, 2, 3]) await fetch(`${base}/api/projects/${created.id}/images`, { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg" }, body: jpeg(n) });
    const p = {
      ...created,
      rooms: [{ id: "r1", name: "Wohnen", area: "20 m²", source: "manual" }],
      floors: [{ id: "eg", name: "Erdgeschoss", short: "EG", image: hashRef(1) }, { id: "og", name: "Obergeschoss", short: "OG", image: hashRef(2), calib: { offset: 12 } }],
      scenes: [{ id: "a", name: "A", image: hashRef(3), roomId: "r1", floorId: "og", plan: { x: 0.5, y: 0.5 }, planSource: "manual", calib: { offset: 5 }, hotspots: [] }],
    };
    const rejected = await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify({ ...p, rooms: [] }) });
    assert.equal(rejected.status, 400);
    assert.equal((await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(p) })).status, 200);
    assert.equal((await fetch(base + "/api/projects/" + p.id + "/publish", { method: "POST", headers })).status, 200);
    await server.stop();
    server = await startServer({ DATA_DIR: dir });
    base = server.base("combined");
    ({ headers } = await login(base));
    const loaded = await (await fetch(base + "/api/projects/" + p.id, { headers })).json();
    assert.deepEqual(loaded.rooms, p.rooms);
    assert.deepEqual(loaded.floors, p.floors);
    assert.deepEqual(loaded.scenes[0].calib, { offset: 5 });
    const open = await (await fetch(base + "/api/public/" + p.publicId)).json();
    assert.deepEqual(open.rooms, [{ id: "r1", name: "Wohnen" }]);
    assert.equal(open.floors.length, 2);
    assert.equal(open.scenes[0].floorId, "og");
    assert.equal(JSON.stringify(open).includes("20 m²"), false);
    assert.equal((await fetch(base + hashRef(2))).status, 200, "Grundriss des zweiten Geschosses ist öffentlich");
    const list = await (await fetch(base + "/api/projects", { headers })).json();
    assert.equal(list[0].roomCount, 1);
    assert.equal(list[0].hasFloorplan, true);
    assert.equal(list[0].draftChanged, false);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Speichern älterer Clients: floorplan wird Erdgeschoss", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-raeume-"));
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const p = await (await fetch(base + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    const url = "data:image/jpeg;base64," + jpeg(4).toString("base64");
    const r = await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify({ ...p, floorplan: url, scenes: [{ id: "a", name: "A", plan: { x: 0.1, y: 0.1 }, hotspots: [] }] }) });
    assert.equal(r.status, 200);
    const saved = await r.json();
    assert.equal(saved.floorplan, undefined);
    assert.equal(saved.floors[0].name, "Erdgeschoss");
    assert.equal(saved.floors[0].image, hashRef(4));
    assert.equal(saved.scenes[0].floorId, "eg");
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Alter Datenordner lädt mit Geschoss, zweiter Lauf ändert nichts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-raeume-"));
  const url = "data:image/jpeg;base64," + jpeg(5).toString("base64");
  await writeFile(path.join(dir, "projects.json"), JSON.stringify({ a: { id: "a", title: "T", settings: {}, floorplan: url, scenes: [] } }));
  const first = await openStorage(dir);
  assert.equal(first.projects.a.floors[0].image, hashRef(5));
  assert.deepEqual((await openStorage(dir)).projects, first.projects);
  await rm(dir, { recursive: true, force: true });
});
