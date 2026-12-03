import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeYaw, draftPayload } from "../public/project-state.js";
test("Blickrichtung bleibt nach mehreren Umdrehungen speicherbar", () => {
  for (const yaw of [-1800, -721, -360, 0, 360, 721, 1800]) {
    const result = normalizeYaw(yaw);
    assert.ok(result >= -180 && result < 180);
    assert.ok(
      Math.abs(
        Math.sin((result * Math.PI) / 180) - Math.sin((yaw * Math.PI) / 180),
      ) < 1e-10,
    );
  }
  assert.equal(normalizeYaw(721), 1);
  assert.equal(normalizeYaw(-721), -1);
});
test("Speichern überträgt nur den Entwurf, keine veröffentlichten Bilder oder Anfragen", () => {
  const scenes = [{ id: "a", image: "draft-image" }];
  const project = {
    id: "private-id",
    title: "Wohnung",
    settings: {},
    scenes,
    published: { scenes: [{ image: "published-image" }] },
    enquiries: [{ email: "private@example.invalid" }],
  };
  const draft = draftPayload(project);
  assert.equal(draft.scenes, scenes);
  assert.equal(draft.published, undefined);
  assert.equal(draft.enquiries, undefined);
  assert.equal(draft.id, undefined);
  assert.ok(!JSON.stringify(draft).includes("published-image"));
  assert.equal(project.published.scenes[0].image, "published-image");
});
