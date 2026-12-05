import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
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

test("Teilen-Dialog zeigt vor dem Veröffentlichen eine gesperrte Vorschau", async () => {
  const read = (name) => readFile(path.join(root, "public", name), "utf8");
  const ui = await read("share-ui.js");
  assert.doesNotMatch(ui, /box\.append\(notPublished\(\)\);\s*return box;/, "Reiter dürfen nicht beim Hinweis enden");
  for (const locked of ["copyLink.disabled = !ready", "copyCode.disabled = !ready", "download.disabled = !ready"]) assert.ok(ui.includes(locked), locked);
});

// Du-Pronomen, Verbformen auf -st und die Imperative, die in der Oberfläche schon vorkamen.
const DU = /(?<![\wäöüÄÖÜß.-])([Dd]u|[Dd]ich|Dir|(von|bei|mit|zu|an|nach) dir|[Dd]ein(e|en|em|er|es)?|(deine)-firma|(bist|hast|kannst|musst|willst|darfst|siehst|brauchst|wirst|möchtest)|(Melde|Lade|Ziehe|Ordne|Drehe|Klicke|Platziere|Wähle|Prüfe|Vergleiche|Trag|Warte|Öffne|Gib|Setze)(?! Sie)|(klicke|setze|verschiebe|bestätige)(?! Sie))(?![\wäöüÄÖÜß])/;

test("Oberflächen sprechen mit „Sie“, nirgends mit „du“", async () => {
  const names = async (dir, pattern) =>
    (await readdir(path.join(root, dir))).filter((n) => pattern.test(n)).map((n) => path.join(dir, n));
  const files = [
    ...(await names("public", /^(?!three\.).*\.(js|html)$/)),
    ...(await names(".", /\.(mjs|command)$/)),
    ...(await names("deploy", /./)),
  ];
  for (const file of files) {
    let text = await readFile(path.join(root, file), "utf8");
    // Der KI-Auftrag richtet sich an das Sprachmodell, nicht an Menschen.
    if (file === "ai.mjs") text = text.replace(/export const AI_TASK = `[^`]*`/, "");
    // Kommentare sieht niemand, der die Anwendung bedient.
    text = text.replace(/(^|\s)(\/\/|#) .*$/gm, "$1");
    assert.doesNotMatch(text, DU, file);
  }
});
