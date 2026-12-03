import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, login } from "./helpers.mjs";
test("Veröffentlichung ist getrennt vom Entwurf und widerrufbar", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-tour-"));
  const server = await startServer({ DATA_DIR: dir });
  try {
    const base = server.base("combined");
    // Anmeldung über Sitzung (früher HTTP-Basic): Cookie + CSRF-Token
    const { headers } = await login(base);
    assert.equal((await fetch(base + "/api/projects")).status, 401);
    let r = await fetch(base + "/api/projects", {
      method: "POST",
      headers,
      body: JSON.stringify({ objectId: "building-1", unitId: "unit-1" }),
    });
    assert.equal(r.status, 201);
    const p = await r.json();
    assert.equal(p.unitId, "unit-1");
    assert.equal(
      (
        await (
          await fetch(base + "/api/projects?unitId=other", { headers })
        ).json()
      ).length,
      0,
    );
    assert.equal(
      (
        await (
          await fetch(base + "/api/projects?unitId=unit-1", { headers })
        ).json()
      ).length,
      1,
    );
    p.title = "Wohnung";
    p.settings.enquiriesEnabled = true;
    p.scenes = [
      {
        id: "room",
        name: "Flur",
        image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
        hotspots: [],
      },
    ];
    assert.equal(
      (
        await fetch(base + "/api/projects/" + p.id, {
          method: "PUT",
          headers,
          body: JSON.stringify(p),
        })
      ).status,
      200,
    );
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
    assert.equal(
      (
        await fetch(base + "/api/projects/" + p.id + "/publish", {
          method: "POST",
          headers,
        })
      ).status,
      200,
    );
    const inquiry = {
      name: "Testperson",
      email: "test@example.invalid",
      message: "Synthetische Testanfrage",
      consent: true,
    };
    assert.equal(
      (
        await fetch(base + "/api/public/" + p.publicId + "/enquiries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(inquiry),
        })
      ).status,
      201,
    );
    assert.equal((await fetch(base + "/api/projects/" + p.id)).status, 401);
    const privateProject = await (
      await fetch(base + "/api/projects/" + p.id, { headers })
    ).json();
    assert.equal(privateProject.enquiries.length, 1);
    p.title = "Entwurf";
    await fetch(base + "/api/projects/" + p.id, {
      method: "PUT",
      headers,
      body: JSON.stringify(p),
    });
    r = await fetch(base + "/api/public/" + p.publicId);
    const published = await r.json();
    assert.equal(published.title, "Wohnung");
    assert.equal(published.unitId, undefined);
    assert.equal(published.objectId, undefined);
    assert.equal(published.enquiries, undefined);
    assert.equal(
      (await (await fetch(base + "/api/projects/" + p.id, { headers })).json())
        .enquiries.length,
      1,
    );
    assert.equal((await fetch(base + "/api/projects/" + p.id, { method: "DELETE" })).status, 401);
    assert.equal((await fetch(base + "/api/projects/" + p.id, { method: "DELETE", headers })).status, 200);
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
    assert.equal((await (await fetch(base + "/api/projects", { headers })).json()).length, 0);
    assert.equal((await (await fetch(base + "/api/projects?trash=1", { headers })).json()).length, 1);
    assert.equal((await fetch(base + "/api/projects/" + p.id, { method: "PUT", headers, body: JSON.stringify(p) })).status, 404);
    assert.equal((await fetch(base + "/api/projects/" + p.id + "/restore", { method: "POST", headers })).status, 200);
    const restored = await (await fetch(base + "/api/projects/" + p.id, { headers })).json();
    assert.equal(restored.scenes.length, 1);
    assert.equal(restored.enquiries.length, 1);
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
    await fetch(base + "/api/projects/" + p.id + "/unpublish", {
      method: "POST",
      headers,
    });
    assert.equal((await fetch(base + "/api/public/" + p.publicId)).status, 404);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
