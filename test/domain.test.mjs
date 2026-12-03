import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, validateImage } from "../domain.mjs";
const project = () => ({
  title: "Wohnung",
  settings: { showAddress: false },
  scenes: [{ id: "a", name: "Flur", hotspots: [] }],
});
test("Freigaben, Raumpositionen und Hotspotziele werden geprüft", () => {
  const p = project();
  assert.equal(validate(p), p);
  assert.throws(() => validate({ ...p, settings: { showAddress: "false" } }));
  assert.throws(() =>
    validate({ ...p, scenes: [{ ...p.scenes[0], plan: { x: 2, y: 0 } }] }),
  );
  assert.throws(() =>
    validate({
      ...p,
      scenes: [
        {
          ...p.scenes[0],
          hotspots: [
            {
              id: "h",
              label: "Weiter",
              type: "nav",
              yaw: 0,
              pitch: 0,
              target: "missing",
            },
          ],
        },
      ],
    }),
  );
});
test("Externe Bildquellen und gefälschte Dateitypen werden zurückgewiesen", () => {
  assert.throws(() => validateImage("https://example.invalid/image.png"));
  assert.throws(() => validateImage("data:image/png;base64,aGVsbG8="));
  assert.throws(() => validateImage("data:image/svg+xml;base64,PHN2Zz4="));
});
