import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, login } from "./helpers.mjs";
import { builtInTarget, emptyUpload } from "../public/operation.js";

const tempDir = () => mkdtemp(path.join(os.tmpdir(), "helios-betrieb-"));

async function operationOf(env) {
  const server = await startServer({ DATA_DIR: await tempDir(), ...env });
  try {
    const base = server.base("combined");
    const { headers } = await login(base);
    return await (await fetch(base + "/api/distribution", { headers })).json();
  } finally {
    await server.stop();
  }
}

test("Betriebsart: Helios, mitinstallierter Webserver oder eigenständig", async () => {
  assert.equal((await operationOf({})).operation, "standalone");
  const helios = await operationOf({ HELIOS_ORIGIN: "https://helios.example" });
  assert.equal(helios.operation, "helios");
  assert.equal(helios.heliosOrigin, "https://helios.example");
  const web = await operationOf({ BUNDLED_WEBSERVER: "caddy" });
  assert.equal(web.operation, "webserver");
  assert.equal(web.heliosOrigin, null);
  // Unter Helios gewinnt Helios, auch wenn nebenher ein Webserver läuft.
  assert.equal((await operationOf({ HELIOS_ORIGIN: "https://helios.example", BUNDLED_WEBSERVER: "caddy" })).operation, "helios");
});

test("Texte je Betriebsart: Helios und Webserver geben die Auslieferung vor, eigenständig führt zum Ziel", () => {
  const helios = emptyUpload({ operation: "helios" }, false);
  assert.match(helios.title, /Helios liefert/);
  assert.equal(helios.optional, true);
  assert.deepEqual(helios.steps, []);
  assert.match(emptyUpload({ operation: "webserver" }, false).title, /Webserver dieser Installation/);
  const alone = emptyUpload({ operation: "standalone" }, false);
  assert.equal(alone.optional, false);
  assert.equal(alone.steps.length, 3);
  assert.match(emptyUpload(null, true).title, /Noch kein geprüftes Ziel/);

  assert.equal(builtInTarget({ operation: "helios", publicBase: "https://helios.example/rundgang" }).title, "Helios (eingebaut)");
  assert.match(builtInTarget({ operation: "helios", publicBase: "https://helios.example/rundgang" }).text, /helios\.example\/rundgang\/r\/…/);
  assert.match(builtInTarget({ operation: "webserver" }).title, /Webserver dieser Installation/);
  assert.equal(builtInTarget(null).title, "Dieser Dienst (eingebaut)");
});
