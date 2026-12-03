import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const bash = spawnSync("bash", ["--version"]).status === 0;

/** Kopiert deploy/ in einen frischen Ordner und führt installieren.sh --nur-erzeugen mit diesen Antworten aus. */
async function lauf(answers, dir) {
  dir ??= await mkdtemp(path.join(os.tmpdir(), "helios-install-"));
  await cp(path.join(root, "deploy"), path.join(dir, "deploy"), { recursive: true });
  const env = { PATH: process.env.PATH, HOME: dir };
  for (const [k, v] of Object.entries(answers)) env["RUNDGANG_" + k] = v;
  const r = spawnSync("bash", [path.join(dir, "deploy/installieren.sh"), "--nur-erzeugen"], { env, encoding: "utf8", input: "" });
  return { ...r, dir, file: (name) => readFile(path.join(dir, "deploy", name), "utf8") };
}

test("Installieren mit Webserver und Verwaltung per Tunnel", { skip: !bash }, async () => {
  const r = await lauf({ WEBSERVER: "ja", DOMAIN: "Rundgang.Beispiel.de", EMAIL: "it@beispiel.de", VERWALTUNG: "tunnel" });
  assert.equal(r.status, 0, r.stderr);
  const env = await r.file(".env");
  assert.match(env, /^PUBLIC_ORIGIN=https:\/\/rundgang\.beispiel\.de$/m);
  assert.match(env, /^ADMIN_ORIGIN=http:\/\/localhost:3511$/m);
  assert.match(env, /^EDITOR_PASSWORD=[0-9a-f]{48}$/m);
  assert.match(env, /^SECRET_KEY=[A-Za-z0-9+/]{43}=$/m);
  assert.equal((await stat(path.join(r.dir, "deploy/.env"))).mode & 0o777, 0o600);
  assert.equal((await stat(path.join(r.dir, "deploy/Caddyfile"))).mode & 0o777, 0o644, "Caddy muss die Datei ohne Sonderrechte lesen können");
  const caddy = await r.file("Caddyfile");
  assert.match(caddy, /email it@beispiel\.de/);
  assert.match(caddy, /^rundgang\.beispiel\.de \{/m);
  assert.match(caddy, /reverse_proxy rundgaenge:3010/);
  assert.doesNotMatch(caddy, /3011/, "ohne Internetzugang zur Verwaltung steht sie nicht im Webserver");
  // Geheimnisse werden nie ausgegeben.
  const secret = env.match(/^SECRET_KEY=(.*)$/m)[1], password = env.match(/^EDITOR_PASSWORD=(.*)$/m)[1];
  assert.ok(!r.stdout.includes(secret) && !r.stdout.includes(password) && !r.stderr.includes(secret));
  assert.match(r.stdout, /nur erzeugt/i);
});

test("Installieren mit Verwaltung im Internet und Zugriffsliste", { skip: !bash }, async () => {
  const r = await lauf({ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", VERWALTUNG: "internet", ZULASSEN: "203.0.113.7 10.8.0.0/24" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(await r.file(".env"), /^ADMIN_ORIGIN=https:\/\/verwaltung\.rundgang\.beispiel\.de$/m);
  const caddy = await r.file("Caddyfile");
  assert.match(caddy, /^verwaltung\.rundgang\.beispiel\.de \{/m);
  assert.match(caddy, /@fremd not remote_ip 203\.0\.113\.7 10\.8\.0\.0\/24/);
  assert.match(caddy, /reverse_proxy rundgaenge:3011/);
  assert.match(caddy, /max_size 64MB/);
});

test("Installieren ohne Webserver: eigene Adressen, kein Caddyfile", { skip: !bash }, async () => {
  const r = await lauf({ WEBSERVER: "nein", PUBLIC_ORIGIN: "https://rundgang.beispiel.de", ADMIN_ORIGIN: "https://verwaltung.beispiel.de" });
  assert.equal(r.status, 0, r.stderr);
  const env = await r.file(".env");
  assert.match(env, /^PUBLIC_ORIGIN=https:\/\/rundgang\.beispiel\.de$/m);
  assert.match(env, /^ADMIN_ORIGIN=https:\/\/verwaltung\.beispiel\.de$/m);
  await assert.rejects(r.file("Caddyfile"), /ENOENT/);
});

test("Installieren: ungültige Angaben stoppen mit Hinweis, nichts wird angelegt", { skip: !bash }, async () => {
  for (const [answers, hint] of [
    [{ WEBSERVER: "ja", DOMAIN: "https://rundgang.beispiel.de", VERWALTUNG: "tunnel" }, /keine gültige Adresse/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang", VERWALTUNG: "tunnel" }, /keine gültige Adresse/],
    [{ WEBSERVER: "ja", DOMAIN: "a.example.de b.example.de", VERWALTUNG: "tunnel" }, /keine gültige Adresse/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", VERWALTUNG: "fern" }, /tunnel/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", VERWALTUNG: "internet", ADMIN_DOMAIN: "rundgang.beispiel.de" }, /verschiedene Adressen/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", VERWALTUNG: "internet", ZULASSEN: "alle; rm -rf" }, /keine Adresse/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", EMAIL: "a b@x.de", VERWALTUNG: "tunnel" }, /E-Mail/],
    [{ WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", EMAIL: "x@y.de#kommentar", VERWALTUNG: "tunnel" }, /E-Mail/],
    [{ WEBSERVER: "nein", PUBLIC_ORIGIN: "http://rundgang.beispiel.de", ADMIN_ORIGIN: "https://v.beispiel.de" }, /keine gültige Adresse/],
    [{ WEBSERVER: "vielleicht" }, /j oder n/],
  ]) {
    const r = await lauf(answers);
    assert.notEqual(r.status, 0, JSON.stringify(answers));
    assert.match(r.stderr, hint, JSON.stringify(answers));
    await assert.rejects(r.file(".env"), /ENOENT/, JSON.stringify(answers));
  }
});

test("Installieren überschreibt eine vorhandene Konfiguration nie von selbst", { skip: !bash }, async () => {
  const answers = { WEBSERVER: "ja", DOMAIN: "rundgang.beispiel.de", VERWALTUNG: "tunnel" };
  const first = await lauf(answers);
  const before = await first.file(".env");
  const second = await lauf(answers, first.dir);
  assert.notEqual(second.status, 0);
  assert.equal(await second.file(".env"), before);
});

test("compose.caddy.yaml: Webserver nur mit nötigen Rechten, Zertifikate im Volume", async () => {
  const text = await readFile(path.join(root, "deploy/compose.caddy.yaml"), "utf8");
  assert.match(text, /BUNDLED_WEBSERVER: caddy/);
  assert.match(text, /cap_drop: \[ALL\]/);
  assert.match(text, /cap_add: \[NET_BIND_SERVICE\]/);
  assert.match(text, /no-new-privileges:true/);
  assert.match(text, /caddy_data:\/data/);
  assert.doesNotMatch(text, /3011/, "kein Host-Port für die Verwaltung");
});
