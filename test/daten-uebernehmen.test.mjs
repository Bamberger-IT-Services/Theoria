import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "deploy/daten-uebernehmen.sh");
const bash = spawnSync("bash", ["--version"]).status === 0;

/** Startet das Skript mit einem nachgebauten docker; ANTWORTEN steuern, was es sieht. */
async function lauf(args, { missing = false, running = false, filled = false, old = "3", neu = "3" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-umzug-"));
  const log = path.join(dir, "docker.log");
  await writeFile(
    path.join(dir, "docker"),
    `#!/bin/bash
echo "$*" >> "${log}"
case "$*" in
  "volume inspect "*) ${missing ? '[ "$3" = heliosrundgaenge_rundgaenge ] && exit 1' : ":"}; exit 0 ;;
  "ps -q --filter "*) ${running ? "echo abc123" : ":"} ;;
  *"ls -A /neu"*) ${filled ? "echo projects.json" : ":"} ;;
  *"find /alt"*) echo ${old} ;;
  *"find /neu"*) echo ${neu} ;;
esac
exit 0
`,
  );
  await chmod(path.join(dir, "docker"), 0o755);
  const r = spawnSync("bash", [script, ...args], { env: { PATH: dir + ":" + process.env.PATH }, encoding: "utf8" });
  return { ...r, calls: await readFile(log, "utf8").catch(() => "") };
}

test("Daten übernehmen: kopiert und prüft die Anzahl, löscht nie", { skip: !bash }, async () => {
  const r = await lauf([]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /heliosrundgaenge_rundgaenge:\/alt:ro -v theoria_rundgaenge:\/neu alpine sh -c cp -a/);
  assert.match(r.stdout, /3 Dateien/);
  assert.doesNotMatch(r.calls, /volume rm|volume prune|rm -rf|down -v/);
});

test("Daten übernehmen: stoppt bei Gefahr, ohne zu kopieren", { skip: !bash }, async () => {
  for (const [args, answers, hint] of [
    [[], { missing: true }, /gibt es nicht/],
    [[], { running: true }, /laufender Container/],
    [[], { filled: true }, /nicht leer/],
    [["gleich", "gleich"], {}, /verschieden/],
    [["a;rm -rf /", "b"], {}, /ungültige Zeichen/],
    [["-v", "b"], {}, /ungültige Zeichen/],
  ]) {
    const r = await lauf(args, answers);
    assert.notEqual(r.status, 0, JSON.stringify([args, answers]));
    assert.match(r.stderr, hint, JSON.stringify([args, answers]));
    assert.doesNotMatch(r.calls, /cp -a/);
  }
});

test("Daten übernehmen: abweichende Dateizahl ist ein Fehler", { skip: !bash }, async () => {
  const r = await lauf([], { old: "5", neu: "4" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /weicht ab/);
});

test("Technische Namen: Projekt und Image heißen theoria", async () => {
  for (const file of ["compose.yaml", "deploy/compose.proxy.yaml"]) assert.match(await readFile(path.join(root, file), "utf8"), /^name: theoria$/m, file);
  assert.equal(JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).name, "theoria");
});
