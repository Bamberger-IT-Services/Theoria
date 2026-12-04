import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EMBED_STEPS, LINK_USES, hasEmbedSites, packageNext } from "../public/share-guide.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Einbetten: Schritte in einfacher Sprache, Freigabe der Website zuerst", () => {
  assert.equal(LINK_USES.length, 3);
  assert.equal(EMBED_STEPS.length, 4);
  assert.match(EMBED_STEPS[0], /Erlaubte Einbettungs-Domains/);
  assert.match(EMBED_STEPS[2], /Individuelles HTML/);
});

test("Hinweis „keine Website freigegeben“ nur, wenn weder eingetragen noch fest konfiguriert", () => {
  assert.equal(hasEmbedSites(null), true, "ohne Angaben kein Alarm");
  assert.equal(hasEmbedSites({ embed: { allowedOrigins: [], fixedOrigins: [] } }), false);
  assert.equal(hasEmbedSites({ embed: { allowedOrigins: ["https://a.example"], fixedOrigins: [] } }), true);
  assert.equal(hasEmbedSites({ embed: { allowedOrigins: [], fixedOrigins: ["https://b.example"] } }), true);
});

test("Paket: ZIP führt ins Internet, einzelne Datei bleibt offline, Helios verweist auf den Link", () => {
  const zip = packageNext("zip", "standalone");
  assert.equal(zip.steps.length, 3);
  assert.match(zip.note, /Auf Webserver hochladen/);
  assert.match(packageNext("zip", "helios").note, /zusätzlich/);
  assert.match(packageNext("zip", "webserver").note, /zusätzlich/);
  const html = packageNext("html", "standalone");
  assert.match(html.steps.join(" "), /USB-Stick/);
  assert.equal(html.note, undefined);
});

test("share-guide.js wird nur über die Verwaltung ausgeliefert und ist verdrahtet", async () => {
  assert.match(await readFile(path.join(root, "server.mjs"), "utf8"), /"share-guide\.js"/);
  assert.match(await readFile(path.join(root, "public/share-ui.js"), "utf8"), /from "\.\/share-guide\.js"/);
});

test("Teilen-Dialog spricht mit „Sie“ und zeigt vor dem Veröffentlichen eine gesperrte Vorschau", async () => {
  const read = (name) => readFile(path.join(root, "public", name), "utf8");
  for (const name of ["share-ui.js", "share-guide.js", "operation.js", "targets-ui.js", "target-tips.js"])
    assert.doesNotMatch(await read(name), /(?<![\wäöüÄÖÜ.])([Dd]u|[Dd]ein(e|en|em|er)?|[Dd]ich)(?![\wäöüÄÖÜ-])/, name);
  const ui = await read("share-ui.js");
  assert.doesNotMatch(ui, /box\.append\(notPublished\(\)\);\s*return box;/, "Reiter dürfen nicht beim Hinweis enden");
  for (const locked of ["copyLink.disabled = !ready", "copyCode.disabled = !ready", "download.disabled = !ready"]) assert.ok(ui.includes(locked), locked);
});
