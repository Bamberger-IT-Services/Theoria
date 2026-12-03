import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer, login } from "./helpers.mjs";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftChanged, publicSnapshot } from "../domain.mjs";

const jpeg =
  "data:image/jpeg;base64," +
  Buffer.from([255, 216, 255, 224, 0, 16]).toString("base64");
const project = () => ({
  title: "Wohnung EG links",
  settings: { showFloorplan: true },
  scenes: [
    { id: "a", name: "Flur", image: jpeg, plan: { x: 0.2, y: 0.3 }, hotspots: [] },
  ],
});

test("„Entwurf geändert“ vergleicht nur veröffentlichte Inhalte", () => {
  const p = project();
  assert.equal(draftChanged(p), false, "nie veröffentlicht");
  p.published = { ...publicSnapshot(p), publishedAt: "2026-11-01T10:00:00Z" };
  assert.equal(draftChanged(p), false, "gerade veröffentlicht");
  // Persistenz über JSON (undefined-Felder fallen weg) ändert nichts.
  const reloaded = JSON.parse(JSON.stringify(p));
  assert.equal(draftChanged(reloaded), false);
  // Interne Felder sind nicht Teil des öffentlichen Stands.
  assert.equal(draftChanged({ ...reloaded, objectId: "x", unitId: "y" }), false);
  // Inhaltliche Änderung am Entwurf wird erkannt …
  const renamed = structuredClone(reloaded);
  renamed.scenes[0].name = "Diele";
  assert.equal(draftChanged(renamed), true);
  // … ebenso eine geänderte Freigabe.
  const settings = structuredClone(reloaded);
  settings.settings.showFloorplan = false;
  assert.equal(draftChanged(settings), true);
  // Zurückgenommen = kein Vergleich mehr.
  assert.equal(draftChanged({ ...renamed, published: undefined }), false);
});

test("Übersicht liefert Status, Kurzangaben und Vorschaubild", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-overview-"));
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    const call = async (url, method = "GET", body) => {
      const r = await fetch(base + url, {
        method,
        headers,
        body: body && JSON.stringify(body),
      });
      assert.ok(r.ok, url + " " + r.status);
      return r;
    };
    const created = await (await call("/api/projects", "POST", {})).json();
    const list = async (q = "") => (await call("/api/projects" + q)).json();
    let [card] = await list();
    assert.equal(card.sceneCount, 0);
    assert.equal(card.hasPreview, false);
    assert.equal(card.draftChanged, false);
    assert.equal(card.scenes, undefined, "keine Bilddaten in der Liste");
    assert.equal((await fetch(base + `/api/projects/${created.id}/preview`, { headers })).status, 404);

    await call(`/api/projects/${created.id}`, "PUT", { ...created, ...project() });
    await call(`/api/projects/${created.id}/publish`, "POST");
    [card] = await list();
    assert.equal(card.published, true);
    assert.ok(card.publishedAt);
    assert.equal(card.draftChanged, false);
    assert.equal(card.sceneCount, 1);
    assert.equal(card.hasPreview, true);

    const draft = await (await call(`/api/projects/${created.id}`)).json();
    draft.scenes[0].name = "Diele";
    await call(`/api/projects/${created.id}`, "PUT", draft);
    [card] = await list();
    assert.equal(card.draftChanged, true);

    const preview = await call(`/api/projects/${created.id}/preview`);
    assert.equal(preview.headers.get("content-type"), "image/jpeg");
    assert.equal((await preview.arrayBuffer()).byteLength, 6);
    assert.equal((await fetch(base + `/api/projects/${created.id}/preview`)).status, 401);

    await call(`/api/projects/${created.id}`, "DELETE");
    [card] = await list("?trash=1");
    assert.ok(card.deletedAt);
    assert.equal((await list()).length, 0);
    await call(`/api/projects/${created.id}/restore`, "POST");
    [card] = await list();
    assert.equal(card.published, false, "wiederhergestellt als Entwurf");

    const font = await fetch(base + "/fonts/roboto-latin-400-normal.woff2");
    assert.equal(font.status, 200);
    assert.equal(font.headers.get("content-type"), "font/woff2");
    const logo = await fetch(base + "/brand/wortmarke.svg");
    assert.equal(logo.headers.get("content-type"), "image/svg+xml");
    assert.equal((await fetch(base + "/icons.js")).status, 200);
    assert.notEqual((await fetch(base + "/fonts/../server.mjs")).status, 200);
    assert.notEqual((await fetch(base + "/brand/x.js", { headers })).status, 200);
  } finally {
    await server.stop();
  }
});
