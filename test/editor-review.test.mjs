// Review-Funde zu PR #15: Rückweg-Regeln, Rückgängig und Speichern bis zum sauberen Stand.
// Importiert den Namensraum, damit jeder Fall für sich scheitert, nicht die ganze Datei.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftChanged, publicSnapshot, validate } from "../domain.mjs";
import * as state from "../public/project-state.js";

const { addReverse, removeReverse, deleteHotspot, draftChanges, publicView } = state;
const hotspot = (id, target, extra = {}) => ({ id, type: "nav", label: id, target, yaw: 0, pitch: 0, ...extra });
const tour = () => ({
  title: "Wohnung",
  settings: {},
  scenes: [
    { id: "a", name: "Flur", hotspots: [hotspot("forward", "b")] },
    { id: "b", name: "Küche", hotspots: [] },
    { id: "c", name: "Bad", hotspots: [] },
  ],
});
const scene = (p, id) => p.scenes.find((s) => s.id === id);
const ids = (p, id) => scene(p, id).hotspots.map((h) => h.id);

test("Automatischer Rückweg ist markiert, ein verknüpfter selbst gesetzter Übergang nicht", () => {
  const p = tour();
  assert.equal(addReverse(p, "a", "forward", "auto").reverseAuto, true);
  const q = tour();
  scene(q, "b").hotspots.push(hotspot("own", "a"));
  assert.equal(addReverse(q, "a", "forward", "x").reverseAuto, undefined);
  assert.equal(scene(q, "a").hotspots[0].reverseAuto, undefined, "Der Hinweg ist nie automatisch");
});

test("Schalter aus löscht einen selbst gesetzten Übergang nicht, er entkoppelt nur", () => {
  const p = tour();
  scene(p, "b").hotspots.push(hotspot("own", "a"));
  addReverse(p, "a", "forward", "x");
  assert.deepEqual(removeReverse(p, "a", "forward"), []);
  assert.deepEqual(ids(p, "b"), ["own"]);
  assert.equal(scene(p, "b").hotspots[0].reverseId, undefined);
  assert.equal(scene(p, "a").hotspots[0].reverseId, undefined);
});

test("Am Rückweg ausgeschaltet bleibt der Hinweg; der Rückweg wird ein eigener Übergang", () => {
  const p = tour();
  addReverse(p, "a", "forward", "auto");
  assert.deepEqual(removeReverse(p, "b", "auto"), []);
  assert.deepEqual(ids(p, "a"), ["forward"]);
  assert.deepEqual(ids(p, "b"), ["auto"]);
  const back = scene(p, "b").hotspots[0];
  assert.equal(back.reverseId, undefined);
  assert.equal(back.reverseAuto, undefined);
  assert.equal(scene(p, "a").hotspots[0].reverseId, undefined);
});

test("Automatischer Rückweg fällt weg und kommt per Rückgängig samt Verknüpfung zurück", () => {
  const p = tour();
  scene(p, "b").hotspots.push(hotspot("first", "c"), hotspot("second", "c"));
  addReverse(p, "a", "forward", "auto");
  scene(p, "b").hotspots.splice(1, 0, scene(p, "b").hotspots.pop());
  const removed = removeReverse(p, "a", "forward");
  assert.equal(removed.length, 1);
  assert.deepEqual(ids(p, "b"), ["first", "second"]);
  assert.equal(state.restoreHotspots(p, removed), 1);
  assert.deepEqual(ids(p, "b"), ["first", "auto", "second"], "An die alte Stelle");
  assert.equal(scene(p, "a").hotspots[0].reverseId, "auto");
  assert.equal(scene(p, "b").hotspots[1].reverseAuto, true);
  assert.equal(scene(p, "b").hotspots[1].reverseId, "forward");
});

test("Hotspot löschen: Rückgängig legt nur die gelöschten zurück, spätere Änderungen bleiben", () => {
  const p = tour();
  addReverse(p, "a", "forward", "auto");
  const removed = deleteHotspot(p, "a", "forward");
  assert.deepEqual(removed.map((r) => r.hotspot.id), ["forward", "auto"]);
  scene(p, "c").hotspots.push(hotspot("later", "a"));
  scene(p, "c").name = "Bad neu";
  state.restoreHotspots(p, removed);
  assert.deepEqual(ids(p, "a"), ["forward"]);
  assert.deepEqual(ids(p, "b"), ["auto"]);
  assert.deepEqual(ids(p, "c"), ["later"], "Später gesetzter Hotspot bleibt");
  assert.equal(scene(p, "a").hotspots[0].reverseId, "auto");
});

test("Hotspot löschen entkoppelt einen selbst gesetzten Gegen-Übergang, Rückgängig verknüpft wieder", () => {
  const p = tour();
  scene(p, "b").hotspots.push(hotspot("own", "a"));
  addReverse(p, "a", "forward", "x");
  const removed = deleteHotspot(p, "a", "forward");
  assert.equal(removed.length, 1);
  assert.deepEqual(ids(p, "b"), ["own"]);
  assert.equal(scene(p, "b").hotspots[0].reverseId, undefined);
  state.restoreHotspots(p, removed);
  assert.equal(scene(p, "b").hotspots[0].reverseId, "forward");
});

test("Rückgängig bleibt gültig, wenn Gegenstück oder Standort inzwischen fehlen", () => {
  const p = tour();
  scene(p, "b").hotspots.push(hotspot("own", "a"));
  addReverse(p, "a", "forward", "x");
  const removed = deleteHotspot(p, "a", "forward");
  deleteHotspot(p, "b", "own");
  state.restoreHotspots(p, removed);
  assert.equal(scene(p, "a").hotspots[0].reverseId, undefined, "Kein Verweis ins Leere");
  validate(p);
  const q = tour();
  const gone = deleteHotspot(q, "a", "forward");
  state.removeScene(q, "b");
  assert.equal(state.restoreHotspots(q, gone), 0, "Ein Übergang zu einem entfernten Standort kommt nicht zurück");
  validate(q);
  const r = tour();
  const twice = deleteHotspot(r, "a", "forward");
  state.restoreHotspots(r, twice);
  assert.equal(state.restoreHotspots(r, twice), 0, "Keine doppelte Kennung");
});

test("Die Markierung ist gültig, erreicht keinen Besucher und ist keine Änderung", () => {
  const p = tour();
  p.settings = { showFloorplan: true };
  p.published = { ...publicSnapshot(p), publishedAt: "x" };
  // Rückweg anlegen ist eine Änderung; die Markierung selbst darf keine sein.
  addReverse(p, "a", "forward", "auto");
  validate(p);
  p.published = JSON.parse(JSON.stringify({ ...publicSnapshot(p), publishedAt: "x" }));
  assert.ok(!JSON.stringify(p.published).includes("reverseAuto"));
  assert.ok(!JSON.stringify(publicView(p)).includes("reverseAuto"));
  delete scene(p, "b").hotspots[0].reverseAuto;
  assert.deepEqual(draftChanges(p), []);
  assert.equal(draftChanged(p), false);
  for (const bad of [false, "ja", 1]) {
    const q = structuredClone(tour());
    addReverse(q, "a", "forward", "auto");
    scene(q, "b").hotspots[0].reverseAuto = bad;
    assert.throws(() => validate(q), /Rückweg/);
  }
  const info = tour();
  scene(info, "a").hotspots.push({ id: "i", type: "info", label: "i", yaw: 0, pitch: 0, reverseAuto: true });
  assert.throws(() => validate(info), /Rückweg/);
});

test("Speichern läuft bis zum sauberen Stand", async () => {
  let dirty = true,
    calls = 0;
  await state.saveUntilClean(async () => {
    calls++;
    if (calls === 2) dirty = false; // erster Lauf: währenddessen kam eine neue Änderung
  }, () => dirty);
  assert.equal(calls, 2);
  await state.saveUntilClean(async () => assert.fail("Sauber: nichts zu speichern"), () => false);
});

test("Speichern bricht beim Fehler ab und läuft nicht endlos", async () => {
  let calls = 0;
  await assert.rejects(
    state.saveUntilClean(async () => {
      calls++;
      throw Error("Server weg");
    }, () => true),
    /Server weg/,
  );
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(state.saveUntilClean(async () => calls++, () => true), /ändert sich/);
  assert.ok(calls > 1 && calls < 20, "begrenzt: " + calls);
});

test("Rückgängig gehört zum Projekt und Standort, in dem es entstand", () => {
  let current = tour(),
    runs = 0;
  const a = current,
    flur = a.scenes[0];
  const undo = state.boundUndo(() => current, null, () => ++runs);
  const sceneUndo = state.boundUndo(() => current, flur, () => ++runs);
  undo();
  assert.equal(runs, 1);
  current = tour(); // anderer Rundgang
  undo();
  sceneUndo();
  assert.equal(runs, 1);
  current = null; // Übersicht
  undo();
  assert.equal(runs, 1);
  current = a;
  state.removeScene(a, "a");
  sceneUndo();
  assert.equal(runs, 1, "Standort inzwischen entfernt");
  undo();
  assert.equal(runs, 2);
});
