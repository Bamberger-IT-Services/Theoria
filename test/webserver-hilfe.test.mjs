import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { targetTip } from "../public/target-tips.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Hinweise zu Fehlern beim Verbindungstest", () => {
  assert.match(targetTip("SFTP: Anmeldung abgelehnt. Benutzer, Passwort oder hinterlegten Schlüssel prüfen."), /Kundenmenü/);
  assert.match(targetTip("Name nicht auflösbar."), /Servername/);
  assert.match(targetTip("FTPS: Das Zertifikat des Servers ist nicht vertrauenswürdig (abgelaufen)."), /Host/);
  assert.match(targetTip("SFTP: Server nicht erreichbar (ETIMEDOUT)."), /Port/);
  assert.match(targetTip("SFTP: Server nicht erreichbar (ENOTFOUND)."), /Schreibweise/);
  assert.match(targetTip("SFTP: Ordner nicht anlegbar. Rechte im Zielordner prüfen (Permission denied)."), /Zielordner/);
  assert.match(targetTip("Testdatei über die öffentliche Adresse nicht abrufbar (ENOTFOUND)."), /öffentliche Adresse/);
  assert.match(targetTip("Zugangsdaten nicht lesbar. Wurde SECRET_KEY geändert? Bitte neu eingeben."), /neu eingegeben/);
  assert.equal(targetTip("Etwas ganz anderes"), "");
  assert.equal(targetTip(undefined), "");
});

test("Die Anleitung für Einsteiger ist verlinkt und vollständig", async () => {
  const guide = await readFile(path.join(root, "docs/anleitungen/12-webserver-von-null.md"), "utf8");
  for (const part of ["Welcher Weg passt zu Ihnen?", "Webspace mieten", "Zugangsdaten anlegen", "FileZilla", "Verbindung testen", "Wenn etwas nicht klappt"])
    assert.ok(guide.includes(part), "Abschnitt fehlt: " + part);
  for (const file of ["public/share-ui.js", "public/targets-ui.js"])
    assert.match(await readFile(path.join(root, file), "utf8"), /helpLink\("webserver-von-null"/, file);
  assert.match(await readFile(path.join(root, "docs/README.md"), "utf8"), /12-webserver-von-null\.md/);
});
