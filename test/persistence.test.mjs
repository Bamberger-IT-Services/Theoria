import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.mjs";
import { generateSecretKey } from "../secrets.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
// Neustart mit demselben SECRET_KEY; Zugriff als API-Client per HTTP-Basic
// (nur mit ALLOW_BASIC_AUTH=1, siehe README „Betrieb“).
const secret = generateSecretKey();
let port = "0";
async function start(dir) {
  const server = await startServer({
    PORT: port,
    DATA_DIR: dir,
    SECRET_KEY: secret,
    EDITOR_PASSWORD: "restart-test-password",
    ALLOW_BASIC_AUTH: "1",
  });
  port = String(server.ports.combined);
  base = server.base("combined");
  return server;
}
async function stop(server) {
  await server.stop();
}
let base;
test("Projekte und Veröffentlichungen überleben Serverneustart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-persistence-"));
  let child;
  const headers = {
    "Content-Type": "application/json",
    Authorization:
      "Basic " + Buffer.from("helios:restart-test-password").toString("base64"),
  };
  try {
    child = await start(dir);
    assert.equal((await fetch(base + "/api/ai/settings")).status, 401);

    const p = await (
      await fetch(base + "/api/projects", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json();
    p.title = "Persistenzprüfung";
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
    assert.equal(
      (
        await fetch(base + "/api/projects/" + p.id, {
          method: "PUT",
          headers: { ...headers, Origin: "https://fremd.invalid" },
          body: JSON.stringify({ ...p, title: "Verboten" }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(base + "/api/projects/" + p.id + "/publish", {
          method: "POST",
          headers,
        })
      ).status,
      400,
    );
    assert.equal(
      (await fetch(base + "/api/projects/missing", { headers })).status,
      404,
    );
    // Editor-Code nur nach Anmeldung, Besucheransicht ohne
    assert.equal((await fetch(base + "/app.js")).status, 401);
    assert.equal((await fetch(base + "/app.js", { headers })).status, 200);
    assert.equal((await fetch(base + "/viewer.js")).status, 200);
    p.scenes = [
      {
        id: "room",
        name: "Flur",
        image:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
        hotspots: [],
      },
    ];
    await fetch(base + "/api/projects/" + p.id, {
      method: "PUT",
      headers,
      body: JSON.stringify(p),
    });
    assert.equal(
      (
        await fetch(base + "/api/projects/" + p.id + "/publish", {
          method: "POST",
          headers,
        })
      ).status,
      200,
    );
    await stop(child);
    child = await start(dir);
    const restored = await (
      await fetch(base + "/api/projects/" + p.id, { headers })
    ).json();
    assert.equal(restored.title, "Persistenzprüfung");
    assert.equal(restored.publicId, p.publicId);
    assert.equal(
      (await (await fetch(base + "/api/public/" + p.publicId)).json()).title,
      "Persistenzprüfung",
    );
  } finally {
    if (child) await stop(child);
    await rm(dir, { recursive: true, force: true });
  }
});
