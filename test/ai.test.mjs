import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAiService, validateAssignments, AI_TASK } from "../ai.mjs";
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
test("KI-Schlüssel verschlüsselt gespeichert und nur im Provider-Header verwendet", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-ai-"));
  try {
    let calls = 0;
    const assignment = {
      sceneId: "a",
      roomName: "Küche",
      x: 0.3,
      y: 0.4,
      confidence: 0.7,
      reason: "Küchenzeile und Fenster passen zum Grundriss.",
    };
    const ai = await createAiService(dir, async (url, options) => {
      calls++;
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(
        options.headers.Authorization,
        "Bearer test-secret-not-a-real-key",
      );
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.equal(body.instructions, AI_TASK);
      assert.equal(body.text.format.strict, true);
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            {
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({ assignments: [assignment] }),
                },
              ],
            },
          ],
        }),
      };
    });
    await ai.save({ apiKey: "test-secret-not-a-real-key", model: "gpt-4.1" });
    assert.ok(
      !(
        await readFile(path.join(dir, "ai-settings.enc.json"), "utf8")
      ).includes("test-secret"),
    );
    const config = await ai.settings();
    assert.equal(config.configured, true);
    assert.equal(config.apiKey, undefined);
    const project = {
      floors: [{ id: "eg", name: "Erdgeschoss", image }],
      scenes: [{ id: "a", name: "Unbekannt", image }],
    };
    const input = {
      consent: false,
      consentTarget: "openai",
      hints: "",
      floors: [{ id: "eg", image }],
      scenes: [{ id: "a", image }],
    };
    await assert.rejects(() => ai.suggest(project, input), /bestätigen/);
    assert.equal(calls, 0);
    const result = await ai.suggest(project, { ...input, consent: true });
    assert.equal(result.assignments[0].roomName, "Küche");
    assert.equal(project.scenes[0].name, "Unbekannt");
    assert.equal(project.scenes[0].plan, undefined);
    assert.equal(calls, 1);
    await ai.save({ model: "gpt-4.1", removeKey: true });
    assert.equal((await ai.settings()).configured, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("Unvollständige, doppelte oder außerhalb liegende KI-Zuordnungen werden abgewiesen", () => {
  const a = {
    sceneId: "a",
    roomName: "Bad",
    x: 0.2,
    y: 0.3,
    confidence: 0.6,
    reason: "Fenster",
  };
  assert.equal(validateAssignments({ assignments: [a] }, ["a"]).length, 1);
  assert.throws(() => validateAssignments({ assignments: [] }, ["a"]));
  assert.throws(() =>
    validateAssignments({ assignments: [{ ...a, x: 2 }] }, ["a"]),
  );
  assert.throws(() =>
    validateAssignments({ assignments: [{ ...a, x: null }] }, ["a"]),
  );
  assert.throws(() => validateAssignments({ assignments: [a, a] }, ["a", "b"]));
});
test("Es läuft höchstens eine kostenpflichtige KI-Anfrage gleichzeitig", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-ai-busy-"));
  let release;
  let entered;
  const started = new Promise((r) => (entered = r));
  const waiting = new Promise((r) => (release = r));
  try {
    const ai = await createAiService(dir, async () => {
      entered();
      await waiting;
      return { ok: false, status: 429 };
    });
    await ai.save({ apiKey: "fake-key", model: "gpt-4.1" });
    const project = { floors: [{ id: "eg", name: "EG", image }], scenes: [{ id: "a", name: "Flur" }] },
      input = {
        consent: true,
        consentTarget: "openai",
        hints: "",
        floors: [{ id: "eg", image }],
        scenes: [{ id: "a", image }],
      };
    const first = ai.suggest(project, input);
    const firstRejected = assert.rejects(first, /Limit/);
    await started;
    await assert.rejects(() => ai.suggest(project, input), /bereits/);
    release();
    await firstRejected;
  } finally {
    release?.();
    await rm(dir, { recursive: true, force: true });
  }
});
