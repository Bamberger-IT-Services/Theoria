// Besucheransicht (Phase 3): Darstellungen, Logik des Sheets, Auslieferung.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftChanged, publicSnapshot, validate } from "../domain.mjs";
import { draftChanges, publicView } from "../public/project-state.js";
import {
  FONT_KEYS,
  LOOK_KEYS,
  countLabel,
  draftView,
  fontOf,
  lookOf,
  neighbourScene,
  outsideBox,
  projectedEnd,
  releaseVelocity,
  rubberBand,
  sceneGroups,
  sheetSnaps,
  snapFor,
  springDone,
  springFor,
  springStep,
  staleLayers,
  tapTarget,
  uid,
  viewName,
} from "../public/tour-logic.js";
import { login, startServer } from "./helpers.mjs";

const IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const project = (settings = {}) => ({
  title: "Wohnung",
  settings,
  scenes: [{ id: "a", name: "Flur", hotspots: [] }],
});
const file = (name) => readFile(new URL("../public/" + name, import.meta.url), "utf8");

test("settings.look und settings.font sind optional und nur mit erlaubten Werten gültig", () => {
  assert.ok(validate(project()));
  for (const look of LOOK_KEYS) assert.ok(validate(project({ look })));
  for (const font of FONT_KEYS) assert.ok(validate(project({ font })));
  for (const look of ["neon", "", 1, null, ["stahl"]])
    assert.throws(() => validate(project({ look })), /Darstellung/);
  for (const font of ["comic", "", 1, null])
    assert.throws(() => validate(project({ font })), /Schrift/);
  assert.deepEqual(LOOK_KEYS, ["stahl", "graphit", "hell", "minimal", "kontrast"]);
  assert.deepEqual(FONT_KEYS, ["barlow", "manrope", "serif"]);
});

test("publicSnapshot führt look und font; ohne Wahl bleibt ein alter Stand unverändert", () => {
  const s = publicSnapshot(project({ look: "graphit", font: "serif" }));
  assert.equal(s.settings.look, "graphit");
  assert.equal(s.settings.font, "serif");

  // Veröffentlicht vor Phase 3: Snapshot ohne die Felder gilt nicht als geändert.
  const old = project({ showFloorplan: true });
  const { look, font, ...oldSettings } = publicSnapshot(old).settings;
  old.published = { ...publicSnapshot(old), settings: oldSettings, publishedAt: "2026-01-01" };
  assert.equal(draftChanged(old), false);

  // Neue Wahl nach dem Veröffentlichen zählt als Änderung.
  const next = { ...old, settings: { ...old.settings, look: "hell" } };
  assert.equal(draftChanged(next), true);
});

test("Standardwerte und unbekannte Werte fallen auf Stahlblau und Barlow zurück", () => {
  assert.equal(lookOf({}), "stahl");
  assert.equal(fontOf({ settings: {} }), "barlow");
  assert.equal(lookOf({ settings: { look: "x" } }), "stahl");
  assert.equal(fontOf({ settings: { font: "serif" } }), "serif");
});

test("Raumliste: heute flach, mit Räumen gruppiert", () => {
  const scenes = [
    { id: "1", name: "Flur", roomId: "r1" },
    { id: "2", name: "Bad" },
    { id: "3", name: "Flur 2", roomId: "r1" },
  ];
  assert.deepEqual(sceneGroups({ scenes }), [{ id: null, name: "", scenes }]);
  assert.deepEqual(sceneGroups({ scenes: [] }), []);
  const grouped = sceneGroups({
    scenes,
    rooms: [{ id: "r1", name: "Flur" }, { id: "r2", name: "Leer" }],
  });
  assert.deepEqual(grouped.map((g) => [g.name, g.scenes.length]), [["Flur", 2], ["Weitere Ansichten", 1]]);
  assert.equal(countLabel(1), "1 Ansicht");
  assert.equal(countLabel(3), "3 Ansichten");
});

test("Vorherige/nächste Ansicht läuft an den Enden um", () => {
  const scenes = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.equal(neighbourScene(scenes, "c", 1).id, "a");
  assert.equal(neighbourScene(scenes, "a", -1).id, "c");
  assert.equal(neighbourScene(scenes, "b", 1).id, "c");
  assert.equal(neighbourScene([], "a", 1), null);
});

test("Vorschau zeigt nur, was veröffentlicht würde", () => {
  const p = {
    ...project({ showDetails: false, showAddress: true, showFloorplan: false }),
    details: "intern",
    address: "Beispielstraße",
    floors: [{ id: "eg", name: "Erdgeschoss", image: IMAGE }],
  };
  p.scenes[0].plan = { x: 0.5, y: 0.5 };
  const v = draftView(p);
  const s = publicSnapshot(p);
  for (const key of ["details", "address"]) assert.equal(v[key], s[key], key);
  assert.deepEqual(v.floors, s.floors);
  assert.equal(v.scenes[0].plan, undefined);
  assert.equal(p.scenes[0].plan.x, 0.5, "Entwurf bleibt unverändert");
});

test("Sheet: Rastpunkte, Gummiband und Einrasten nach Tempo", () => {
  const snaps = sheetSnaps(800, 20);
  assert.deepEqual(snaps, { full: 76, half: 360, closed: 800 });
  // Ohne Tempo gewinnt der nächste Rastpunkt, mit Tempo die ausgelaufene Position.
  assert.equal(snapFor(projectedEnd(400, 0), snaps), "half");
  assert.equal(snapFor(projectedEnd(400, 1500), snaps), "closed");
  assert.equal(snapFor(projectedEnd(400, -1500), snaps), "full");
  assert.equal(snapFor(projectedEnd(650, 0), snaps), "closed");
  assert.equal(rubberBand(300, 76, 800), 300, "1:1 unterhalb des oberen Rastpunkts");
  const stretched = rubberBand(-100, 76, 800);
  assert.ok(stretched < 76 && stretched > -100, "darüber gebremst");
  assert.equal(releaseVelocity([{ y: 100, t: 0 }, { y: 200, t: 100 }]), 1000);
  assert.equal(releaseVelocity([{ y: 100, t: 0 }]), 0);
  // Nur die letzten 100 ms zählen; nach kurzem Stillhalten kein Schwung mehr.
  assert.equal(releaseVelocity([{ y: 0, t: 0 }, { y: 100, t: 400 }, { y: 200, t: 500 }]), 1000);
  assert.equal(releaseVelocity([{ y: 100, t: 0 }, { y: 200, t: 100 }], 300), 0);
});

test("Sheet: Feder erreicht das Ziel und schwingt nur mit Schwung über", () => {
  const run = (v0) => {
    const spring = springFor(v0);
    let x = 400, v = v0, top = Infinity;
    for (let i = 0; i < 600; i++) {
      ({ x, v } = springStep({ x, v, target: 100, ...spring, dt: 1 / 120 }));
      top = Math.min(top, x);
      if (springDone({ x, v, target: 100 })) return { i, top };
    }
    return { i: Infinity, top };
  };
  assert.ok(run(0).i < 600);
  assert.ok(run(0).top > 99, "ohne Schwung kein Überschwingen");
  assert.ok(run(-2000).top < 100, "mit Schwung leichtes Überschwingen");
});

test("Dialog: Innenrand zählt als innen, nur der Hintergrund als außen", () => {
  const box = { left: 100, right: 500, top: 50, bottom: 400 };
  assert.equal(outsideBox(box, 110, 60), false, "Innenrand");
  assert.equal(outsideBox(box, 100, 400), false, "Kante");
  assert.equal(outsideBox(box, 99, 200), true);
  assert.equal(outsideBox(box, 300, 401), true);
});

test("Ebenen: vor dem Einfügen bleibt nur die oberste sichtbare", () => {
  const a = { shown: true }, b = { shown: true }, c = { shown: false };
  const isShown = (l) => l.shown;
  assert.deepEqual(staleLayers([a], isShown), []);
  assert.deepEqual(staleLayers([a, c], isShown), [c], "unfertige Ebene fällt weg, die sichtbare bleibt");
  assert.deepEqual(staleLayers([a, b, c], isShown), [a, c]);
  assert.deepEqual(staleLayers([], isShown), []);
});

test("Sheet: Antippen richtet sich nach dem Ziel, nicht nach dem letzten Halt", () => {
  assert.equal(tapTarget("half", false), "half", "Kopf antippen beim Öffnen schließt nicht");
  assert.equal(tapTarget("half", true), "full");
  assert.equal(tapTarget("full", true), "half");
  assert.equal(tapTarget("closed", false), "closed", "Kopf antippen beim Schließen öffnet nicht");
});

test("IDs ohne crypto.randomUUID: eindeutig, auch über http://<LAN-IP> nutzbar", async () => {
  assert.notEqual(uid(), uid());
  for (const name of ["viewer.js", "appearance-ui.js", "tour-logic.js"])
    assert.doesNotMatch((await file(name)).replace(/\/\*\*.*\*\//g, ""), /crypto\.randomUUID\(/, name);
});

test("Anfrageformular trägt das Köderfeld website für den Server", async () => {
  const viewer = await file("viewer.js");
  assert.match(viewer, /website\.name = "website"/);
  assert.match(viewer, /website\.tabIndex = -1/);
  assert.match(viewer, /website\.autocomplete = "off"/);
  assert.match(viewer, /website: website\.value/);
});

test("Jede Darstellung und Schrift hat einen Block in style.css, Schriften liegen lokal", async () => {
  const css = await file("style.css");
  for (const look of LOOK_KEYS) assert.ok(css.includes(`.tour-stage[data-look="${look}"]`), look);
  for (const font of FONT_KEYS) assert.ok(css.includes(`[data-font="${font}"]`), font);
  const urls = [...css.matchAll(/url\("\/fonts\/([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 8);
  for (const name of urls) assert.ok((await stat(new URL("../public/fonts/" + name, import.meta.url))).size > 1000, name);
  assert.doesNotMatch(css, /https?:\/\//, "keine externen Quellen");
  for (const name of ["BARLOW-CONDENSED", "MANROPE", "SOURCE-SERIF-4"])
    assert.match(await file("fonts/" + name + "-LICENSE.txt"), /SIL Open Font License/);
});

test("Viewer bleibt eigenes Bundle: kein Editor-Code, keine Kopfzeile, keine Inline-Skripte", async () => {
  const html = await file("viewer.html");
  assert.doesNotMatch(html, /app-header|app\.js|style=|<script(?![^>]*src=)/);
  assert.match(html, /viewport-fit=cover/);
  const viewer = await file("viewer.js");
  const imports = [...viewer.matchAll(/from "\.\/([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ["icons.js", "pano.js", "tour-logic.js"]);
  assert.match(viewer, /export function renderTour/);
  assert.doesNotMatch(viewer, /alert\(/);
  const app = await file("app.js");
  assert.doesNotMatch(app, /function (renderTour|publicTour|enquiryForm)\b/);
  assert.doesNotMatch(app, /startsWith\("\/r\/"\)/);
  assert.match(app, /import \{ renderTour \} from ".\/viewer.js"/);
});

test("Auslieferung: Logik und Schriften öffentlich, Darstellungs-Dialog nur in der Verwaltung", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-besucher-"));
  const server = await startServer({ DATA_DIR: dir, PUBLIC_PORT: "0", ADMIN_PORT: "0" });
  try {
    const pub = server.base("public"), admin = server.base("admin");
    for (const route of ["/tour-logic.js", "/fonts/barlow-condensed-latin-600-normal.woff2", "/fonts/manrope-latin-600-normal.woff2", "/fonts/source-serif-4-latin-600-normal.woff2"])
      assert.equal((await fetch(pub + route)).status, 200, route);
    assert.equal((await fetch(pub + "/appearance-ui.js")).status, 404);
    const { headers } = await login(admin);
    assert.equal((await fetch(admin + "/appearance-ui.js", { headers })).status, 200);

    // Gewählte Darstellung kommt erst mit dem Veröffentlichen an.
    const p = await (await fetch(admin + "/api/projects", { method: "POST", headers, body: "{}" })).json();
    const put = (value) => fetch(admin + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(value) });
    p.scenes = [{ id: "flur", name: "Flur", image: IMAGE, hotspots: [] }];
    p.settings.look = "kontrast";
    p.settings.font = "manrope";
    assert.equal((await put(p)).status, 200);
    assert.equal((await fetch(admin + "/api/projects/" + p.id + "/publish", { method: "POST", headers })).status, 200);
    const seen = async () => (await (await fetch(pub + "/api/public/" + p.publicId)).json()).settings;
    assert.deepEqual([(await seen()).look, (await seen()).font], ["kontrast", "manrope"]);
    p.settings.look = "hell";
    assert.equal((await put(p)).status, 200);
    assert.equal((await seen()).look, "kontrast");
    assert.equal((await put({ ...p, settings: { ...p.settings, look: "neon" } })).status, 400);
  } finally {
    await server.stop();
  }
});

test("Editor und Server erkennen eine geänderte Darstellung gleich", () => {
  const p = { title: "T", scenes: [], settings: {}, published: null };
  p.published = publicSnapshot(p);
  assert.deepEqual(draftChanges(p), []);
  p.settings.look = "graphit";
  assert.equal(draftChanged(p), true);
  assert.deepEqual(draftChanges(p), ["Darstellung für Besucher geändert"]);
  assert.deepEqual(JSON.parse(JSON.stringify(publicView(p))), JSON.parse(JSON.stringify(publicSnapshot(p))));
});

test("Kurzname nur unter dem eigenen Raum", () => {
  assert.equal(viewName("Küche · Fenster", "Küche"), "Fenster");
  assert.equal(viewName("Küche · Fenster · links", "Küche"), "Fenster · links");
  assert.equal(viewName("Haus A · Bad", "Weitere Ansichten"), "Haus A · Bad");
  assert.equal(viewName("Haus A · Bad", ""), "Haus A · Bad");
  assert.equal(viewName("Küche", "Küche"), "Küche");
});
