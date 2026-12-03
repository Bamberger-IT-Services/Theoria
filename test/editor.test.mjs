// Phase 2: reine Editor-Logik (Vergleich mit dem veröffentlichten Stand, Hotspots)
// und die Datenfelder, die dafür durch domain.mjs und den Server müssen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftChanged, publicSnapshot, validate } from "../domain.mjs";
import {
  addReverse,
  deleteHotspot,
  draftChanges,
  nearestTarget,
  publicView,
  publicationState,
  publishBlockers,
  publishWarnings,
  removeReverse,
  removeScene,
} from "../public/project-state.js";
import { ratioText, validatePanoramaDimensions, validatePanoramaFile } from "../public/panorama-import.js";
import { login, startServer } from "./helpers.mjs";

const jpeg = (byte = 224) =>
  "data:image/jpeg;base64," + Buffer.from([255, 216, 255, byte, 0, 16]).toString("base64");
const draft = () => ({
  title: "Wohnung",
  address: "Beispielstraße",
  details: "65 m²",
  settings: { showFloorplan: true, showAddress: true, showDetails: true, enquiriesEnabled: false },
  floors: [{ id: "eg", name: "Erdgeschoss", short: "EG", image: jpeg(225) }],
  scenes: [
    {
      id: "a",
      name: "Flur",
      image: jpeg(),
      yaw: 0,
      pitch: 0,
      plan: { x: 0.2, y: 0.3 },
      hotspots: [
        { id: "h1", type: "nav", label: "Küche", target: "b", yaw: 10, pitch: 0 },
        { id: "h2", type: "info", label: "Heizung", text: "Neu", yaw: 40, pitch: 5 },
      ],
    },
    { id: "b", name: "Küche", image: jpeg(226), plan: { x: 0.6, y: 0.3 }, hotspots: [] },
    { id: "c", name: "Bad", image: jpeg(227), hotspots: [] },
  ],
});
/** Wie nach dem Laden vom Server: veröffentlicht und einmal durch JSON. */
const published = () => {
  const p = draft();
  p.published = { ...publicSnapshot(p), publishedAt: "2026-10-28T10:00:00.000Z" };
  return JSON.parse(JSON.stringify(p));
};

test("Status im Kopf: Entwurf, entspricht Entwurf, älterer Stand", () => {
  assert.deepEqual(publicationState(draft()), {
    kind: "draft",
    label: "Entwurf · nicht öffentlich",
    action: "Veröffentlichen",
    changes: [],
  });
  const p = published();
  assert.equal(publicationState(p).kind, "same");
  assert.equal(publicationState(p).label, "Öffentlich · entspricht Entwurf");
  p.title = "Neu";
  let state = publicationState(p);
  assert.equal(state.label, "Älterer Stand · 1 Änderung");
  assert.equal(state.action, "Änderungen veröffentlichen");
  p.scenes[0].name = "Diele";
  state = publicationState(p);
  assert.equal(state.label, "Älterer Stand · 2 Änderungen");
});

test("Änderungsliste benennt jede Art von Änderung", () => {
  const cases = [
    [(p) => (p.title = "Neu"), "Titel geändert: Neu"],
    [(p) => (p.scenes[0].name = "Diele"), "Aufnahme umbenannt: Flur → Diele"],
    [(p) => (p.scenes[0].image = jpeg(228)), "Panorama ersetzt: Flur"],
    [(p) => (p.scenes[0].yaw = 12), "Startblick geändert: Flur"],
    [(p) => (p.scenes[2].plan = { x: 0.5, y: 0.5 }), "Im Grundriss platziert: Bad"],
    [(p) => delete p.scenes[1].plan, "Aus dem Grundriss entfernt: Küche"],
    [(p) => (p.scenes[0].plan = { x: 0.21, y: 0.3 }), "Position im Grundriss geändert: Flur"],
    [(p) => p.scenes.push({ id: "d", name: "Keller", hotspots: [] }), "Neue Aufnahme: Keller"],
    [(p) => removeScene(p, "c"), "Aufnahme entfernt: Bad"],
    [(p) => p.scenes.reverse(), "Reihenfolge der Aufnahmen geändert"],
    [(p) => (p.scenes[0].hotspots[0].yaw = 11), "Übergang geändert in Flur: Küche"],
    [(p) => (p.scenes[0].hotspots[1].text = "Alt"), "Info-Punkt geändert in Flur: Heizung"],
    [(p) => p.scenes[1].hotspots.push({ id: "n", type: "nav", label: "Flur", target: "a", yaw: 0, pitch: 0 }), "Übergang neu in Küche: Flur"],
    [(p) => (p.scenes[0].hotspots = p.scenes[0].hotspots.slice(1)), "Übergang entfernt in Flur: Küche"],
    [(p) => p.scenes[0].hotspots.reverse(), "Reihenfolge der Hotspots geändert in Flur"],
    [(p) => (p.floors[0].image = jpeg(229)), "Grundriss ersetzt"],
    [(p) => (p.floors = []), "Grundriss entfernt"],
    [(p) => (p.details = "70 m²"), "Miete und Fläche geändert"],
    [(p) => (p.address = "Andere Straße"), "Adresse geändert"],
    [(p) => (p.settings.enquiriesEnabled = true), "Freigabe geändert: Anfrageformular aktiv an"],
  ];
  for (const [change, text] of cases) {
    const p = published();
    change(p);
    assert.ok(draftChanges(p).includes(text), text + " fehlt in " + JSON.stringify(draftChanges(p)));
    assert.equal(draftChanged(p), true, "Server erkennt ebenfalls: " + text);
  }
});

test("Interne Felder zählen nicht als Änderung (gleiches Ergebnis wie am Server)", () => {
  const p = published();
  p.objectId = "x";
  p.unitId = "y";
  p.scenes[0].planSource = "manual";
  p.scenes[0].thumb = jpeg(230);
  p.scenes[0].aiAssignment = { confidence: 0.5 };
  p.scenes[0].hotspots[0].reverseId = "r";
  assert.deepEqual(draftChanges(p), []);
  assert.equal(draftChanged(p), false);
});

test("Ausgeblendete Angaben erzeugen eine Änderung statt einer je Standort", () => {
  const p = published();
  p.settings.showFloorplan = false;
  assert.deepEqual(draftChanges(p), ["Freigabe geändert: Grundriss zeigen aus"]);
  const q = published();
  q.settings.showDetails = false;
  assert.deepEqual(draftChanges(q), ["Freigabe geändert: Miete und Fläche zeigen aus"]);
  // Solange die Adresse nicht öffentlich ist, ändert ihr Text nichts am öffentlichen Stand.
  const r = draft();
  r.settings.showAddress = false;
  r.published = JSON.parse(JSON.stringify({ ...publicSnapshot(r), publishedAt: "x" }));
  r.address = "Geheim";
  assert.deepEqual(draftChanges(r), []);
  assert.equal(draftChanged(r), false);
});

test("publicView entspricht publicSnapshot aus domain.mjs", () => {
  for (const change of [
    () => {},
    (p) => (p.settings.showFloorplan = false),
    (p) => (p.settings.showDetails = false),
    (p) => (p.settings.showAddress = false),
  ]) {
    const p = draft();
    change(p);
    assert.deepEqual(JSON.parse(JSON.stringify(publicView(p))), JSON.parse(JSON.stringify(publicSnapshot(p))));
  }
});

test("Warnungen und Sperren vor dem Veröffentlichen", () => {
  const p = draft();
  assert.deepEqual(publishWarnings(p), [
    "1 Standort ist nicht im Grundriss und erscheint dort nicht.",
    "1 Standort hat keinen Übergang dorthin und ist nur über die Raumauswahl erreichbar.",
  ]);
  p.scenes[1].planSource = "ai";
  p.scenes[0].planSource = "ai";
  assert.ok(publishWarnings(p).includes("2 KI-Schätzungen sind noch nicht bestätigt und würden so veröffentlicht."));
  p.floors = [];
  assert.ok(!publishWarnings(p).some((w) => w.includes("nicht im Grundriss")));
  assert.ok(!publishWarnings(p).some((w) => w.includes("Weitere Ansichten")), "Ohne Räume gibt es die Gruppe nicht");
  p.rooms = [{ id: "r", name: "Flur" }];
  p.scenes[0].roomId = "r";
  assert.ok(publishWarnings(p).includes("2 Aufnahmen haben keinen Raum und erscheinen unter „Weitere Ansichten“."));
  p.scenes[1].roomId = "r";
  assert.ok(publishWarnings(p).includes("1 Aufnahme hat keinen Raum und erscheint unter „Weitere Ansichten“."));
  assert.deepEqual(publishBlockers(p), []);
  p.scenes[2].image = null;
  assert.deepEqual(publishBlockers(p), ["Ohne Panorama: Bad"]);
  assert.deepEqual(publishBlockers({ scenes: [] }), ["Es gibt noch keine Aufnahmen."]);
});

test("Ziel-Vorbelegung: nächster noch nicht verbundener Standort", () => {
  const p = {
    scenes: [
      { id: "a", plan: { x: 0.5, y: 0.5 }, hotspots: [] },
      { id: "far", plan: { x: 0.9, y: 0.9 }, hotspots: [] },
      { id: "near", plan: { x: 0.5, y: 0.6 }, hotspots: [] },
      { id: "unplaced", hotspots: [] },
    ],
  };
  assert.equal(nearestTarget(p, "a").id, "near");
  p.scenes[0].hotspots.push({ id: "h", type: "nav", target: "near" });
  assert.equal(nearestTarget(p, "a").id, "far");
  p.scenes[0].hotspots.push({ id: "i", type: "nav", target: "far" });
  assert.equal(nearestTarget(p, "a").id, "unplaced", "Unverbunden schlägt Nähe");
  p.scenes[0].hotspots.push({ id: "j", type: "nav", target: "unplaced" });
  assert.equal(nearestTarget(p, "a").id, "near", "Alle verbunden: wieder der nächste");
  assert.equal(nearestTarget({ scenes: [{ id: "a", hotspots: [] }] }, "a"), null);
  assert.equal(nearestTarget(p, "fehlt"), null);
});

test("Ohne Grundriss folgt die Vorbelegung der Listenreihenfolge ab dem aktuellen Standort", () => {
  const p = { scenes: ["a", "b", "c"].map((id) => ({ id, hotspots: [] })) };
  assert.equal(nearestTarget(p, "b").id, "c");
  assert.equal(nearestTarget(p, "c").id, "a");
});

test("Rückweg anlegen, entfernen und mit dem Hotspot löschen", () => {
  const p = draft();
  p.scenes[1].yaw = 320;
  p.scenes[1].pitch = 12;
  const back = addReverse(p, "a", "h1", "r1");
  assert.equal(back.id, "r1");
  assert.equal(back.target, "a");
  assert.equal(back.label, "Zurück zu Flur");
  assert.equal(back.yaw, -40, "Blickrichtung des Ziels, normalisiert");
  assert.equal(back.pitch, 12);
  assert.equal(p.scenes[0].hotspots[0].reverseId, "r1");
  assert.equal(back.reverseId, "h1");
  validate(p);
  assert.equal(removeReverse(p, "a", "h1").length, 1);
  assert.equal(p.scenes[1].hotspots.length, 0);
  assert.equal(p.scenes[0].hotspots[0].reverseId, undefined);
  assert.deepEqual(removeReverse(p, "a", "h1"), []);
  addReverse(p, "a", "h1", "r2");
  assert.equal(deleteHotspot(p, "a", "h1").length, 2);
  assert.equal(p.scenes[1].hotspots.length, 0);
  assert.equal(deleteHotspot(p, "a", "h2").length, 1);
  assert.deepEqual(deleteHotspot(p, "a", "fehlt"), []);
});

test("Rückweg verknüpft einen vorhandenen Gegen-Übergang, statt ihn zu verdoppeln", () => {
  const p = draft();
  p.scenes[1].hotspots.push({ id: "alt", type: "nav", label: "Zum Flur", target: "a", yaw: 1, pitch: 1 });
  const back = addReverse(p, "a", "h1", "neu");
  assert.equal(back.id, "alt");
  assert.equal(p.scenes[1].hotspots.length, 1);
  assert.equal(addReverse(p, "a", "h2", "x"), null, "Info-Punkte haben keinen Rückweg");
});

test("Langer Standortname sprengt die Beschriftung des Rückwegs nicht", () => {
  const p = draft();
  p.scenes[0].name = "x".repeat(150);
  addReverse(p, "a", "h1", "r");
  validate(p);
});

test("Standort entfernen nimmt Übergänge dorthin mit und bleibt speicherbar", () => {
  const p = draft();
  addReverse(p, "a", "h1", "r");
  removeScene(p, "b");
  assert.deepEqual(p.scenes.map((s) => s.id), ["a", "c"]);
  assert.deepEqual(p.scenes[0].hotspots.map((h) => h.id), ["h2"]);
  validate(p);
  const q = draft();
  addReverse(q, "a", "h1", "r");
  removeScene(q, "a");
  assert.deepEqual(q.scenes[0].hotspots, [], "Der Rückweg zum entfernten Standort verschwindet");
  validate(q);
});

test("reverseId und Vorschaubild werden geprüft", () => {
  const p = draft();
  p.scenes[0].hotspots[0].reverseId = "r";
  p.scenes[0].thumb = jpeg(231);
  validate(p);
  for (const bad of [5, "", "x".repeat(101), null]) {
    const q = structuredClone(p);
    q.scenes[0].hotspots[0].reverseId = bad;
    assert.throws(() => validate(q), /Rückweg/);
  }
  const info = structuredClone(p);
  info.scenes[0].hotspots[1].reverseId = "r";
  assert.throws(() => validate(info), /Rückweg/);
  const thumb = structuredClone(p);
  thumb.scenes[0].thumb = "https://example.invalid/a.jpg";
  assert.throws(() => validate(thumb));
});

test("Ablehnungsgründe nennen Format, Seitenverhältnis und Auflösung", () => {
  assert.equal(ratioText(4000, 3000), "4:3");
  assert.equal(ratioText(1920, 1080), "16:9");
  assert.equal(ratioText(3000, 2500), "1,20:1");
  assert.throws(() => validatePanoramaDimensions(4000, 3000), /Seitenverhältnis 4:3 .*2:1/);
  assert.throws(() => validatePanoramaDimensions(800, 400), /Auflösung 800 × 400 px .*1024 × 512/);
  assert.throws(() => validatePanoramaFile({ name: "Exposé.pdf", type: "application/pdf", size: 1 }), /Dateiformat PDF/);
  assert.throws(() => validatePanoramaFile({ name: "ohne", type: "", size: 1 }), /^Error: Dateiformat wird/);
  assert.throws(() => validatePanoramaFile({ name: "a.jpg", type: "image/jpeg", size: 65 * 1024 * 1024 }), /64 MB/);
  assert.doesNotThrow(() => validatePanoramaFile({ name: "a.jpg", type: "image/jpeg", size: 1 }));
});

test("Server behält reverseId und Vorschaubild, gibt beides nicht öffentlich aus", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-editor-"));
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const call = async (url, method = "GET", body) => {
      const r = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
      assert.ok(r.ok, url + " " + r.status);
      return r;
    };
    const created = await (await call("/api/projects", "POST", {})).json();
    const p = draft();
    addReverse(p, "a", "h1", "r");
    p.scenes[0].thumb = jpeg(232);
    await call("/api/projects/" + created.id, "PUT", { ...p });
    const loaded = await (await call("/api/projects/" + created.id)).json();
    assert.equal(loaded.scenes[0].hotspots[0].reverseId, "r");
    assert.equal(loaded.scenes[1].hotspots[0].reverseId, "h1");
    assert.match(loaded.scenes[0].thumb, /^\/bilder\/[0-9a-f]{64}\.jpg$/);
    const preview = await call("/api/projects/" + created.id + "/preview");
    assert.deepEqual(
      Buffer.from(await preview.arrayBuffer()),
      Buffer.from(p.scenes[0].thumb.split(",")[1], "base64"),
      "Die Übersicht lädt das Vorschaubild statt des Panoramas",
    );
    await call("/api/projects/" + created.id + "/publish", "POST");
    const after = await (await call("/api/projects/" + created.id)).json();
    assert.deepEqual(draftChanges(after), [], "Direkt nach dem Veröffentlichen keine Änderungen");
    const open = await (await fetch(base + "/api/public/" + created.publicId)).json();
    assert.equal(open.scenes[0].hotspots[0].reverseId, undefined);
    assert.equal(open.scenes[0].thumb, undefined);
  } finally {
    await server.stop();
  }
});
