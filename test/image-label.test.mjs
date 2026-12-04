import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// Intern: image.yml und die Vorlage für GitHub. Im öffentlichen Export liegt die Vorlage unter .github.
const files = [".forgejo/workflows/image.yml", "deploy/github-image.yml", ".github/workflows/image.yml"];

test("Image-Bau: Label version ist die Versionsnummer aus package.json", async (t) => {
  if (spawnSync("bash", ["--version"]).status) return t.skip("ohne bash");
  const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  let checked = 0;
  for (const file of files) {
    const text = await readFile(path.join(root, file), "utf8").catch(() => null);
    if (text === null) continue;
    const [, name, command] = text.match(/^ +(\w*VERSION)="\$\((sed .* package\.json)\)"$/m) || [];
    assert.ok(command, file + ": liest die Version nicht aus package.json");
    assert.equal(execFileSync("bash", ["-c", command], { cwd: root, encoding: "utf8" }).trim(), version, file);
    assert.ok(text.includes(`--label "org.opencontainers.image.version=$${name}"`), file + ": Label fehlt");
    checked++;
  }
  assert.ok(checked > 0);
});
