import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHelp, markdownToHtml, parseDoc, parseDocsUrl } from "../help.mjs";
import { HELP_TOPICS } from "../public/help-ui.js";
import { expectStartFailure, login, startServer } from "./helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const guides = path.join(root, "docs/anleitungen");
const md = (text) => markdownToHtml(text);

async function loadGuides() {
  const names = (await readdir(guides)).filter((n) => n.endsWith(".md")).sort();
  return Promise.all(
    names.map(async (file) => ({ file, ...parseDoc(await readFile(path.join(guides, file), "utf8")) })),
  );
}

async function appSources() {
  const names = (await readdir(path.join(root, "public"))).filter(
    (n) => n.endsWith(".js") && !n.startsWith("three."),
  );
  return (await Promise.all(names.map((n) => readFile(path.join(root, "public", n), "utf8")))).join("\n");
}

/** Alle Stellen im Code, die eine Anleitung öffnen: [id, Abschnitt]. */
function helpCalls(source) {
  const calls = [];
  for (const m of source.matchAll(/\b(?:helpLink|openHelp)\("([^"]+)"(?:,\s*(?:"([^"]+)"|\{[^}]*\}))?/g)) {
    const anchor = m[2] ?? /anchor:\s*"([^"]+)"/.exec(m[0])?.[1];
    calls.push([m[1], anchor]);
  }
  return calls;
}

test("Markdown: Überschriften, Listen, Tabellen, Code, Zitate", () => {
  assert.equal(md("## Häufige Probleme"), '<h2 id="hilfe-häufige-probleme">Häufige Probleme</h2>');
  assert.equal(md("### 1. Rundgang **anlegen**"), '<h3 id="hilfe-1-rundgang-anlegen">1. Rundgang <strong>anlegen</strong></h3>');
  assert.equal(md("## A\n\n## A"), '<h2 id="hilfe-a">A</h2><h2 id="hilfe-a-1">A</h2>');
  assert.equal(md("Eins *zwei* **drei** `vier`"), "<p>Eins <em>zwei</em> <strong>drei</strong> <code>vier</code></p>");
  assert.equal(md("2 * 3 * 4"), "<p>2 * 3 * 4</p>");
  assert.equal(md("- a\n- b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(md("1. a\n   - b\n   - c\n2. d"), "<ol><li>a<ul><li>b</li><li>c</li></ul></li><li>d</li></ol>");
  assert.equal(md("3. a"), '<ol start="3"><li>a</li></ol>');
  assert.equal(
    md("1. a:\n\n   ```sh\n   x <y\n\n   z\n   ```\n\n2. b"),
    "<ol><li><p>a:</p><pre><code>x &lt;y\n\nz</code></pre></li><li>b</li></ol>",
  );
  assert.equal(md("> **Hinweis:** x"), "<blockquote><p><strong>Hinweis:</strong> x</p></blockquote>");
  assert.equal(md("---"), "<hr>");
  const table = md("| A | B |\n|---|:-:|\n| `x` | y \\| z |\n| nur eins |");
  assert.match(table, /<th>A<\/th><th>B<\/th>/);
  assert.match(table, /<td><code>x<\/code><\/td><td>y \| z<\/td>/);
  assert.match(table, /<td>nur eins<\/td><td><\/td>/);
  assert.doesNotMatch(table, /style=/, "Ausrichtung nicht über Style-Attribute");
});

test("Markdown: rohes HTML bleibt Text", () => {
  for (const source of [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<!-- Kommentar -->",
    "<details open><summary>x</summary></details>",
    "- <b>x</b>",
    "| <i>a</i> |\n|---|\n| <svg onload=alert(1)> |",
    "> <iframe src=//evil.test></iframe>",
    "## <style>*{}</style>",
    "**<u>x</u>**",
    "[<b>x</b>](https://beispiel.test)",
    "![<b>\"x](../bilder/screens/01-uebersicht.jpg)",
    "```\n</code></pre><script>alert(1)</script>\n```",
    "`</code><script>`",
  ]) {
    const html = md(source);
    assert.doesNotMatch(html, /<(script|img src=x|!--|details|b>|i>|svg|iframe|style|u>)/i, source);
  }
});

test("Markdown: Links nur http(s), Sprungmarken und andere Anleitungen", () => {
  assert.equal(
    md("[a](https://beispiel.test/x?y=1&z=2)"),
    '<p><a href="https://beispiel.test/x?y=1&amp;z=2" target="_blank" rel="noopener noreferrer">a</a></p>',
  );
  assert.match(md("[a](HTTP://beispiel.test)"), /href="HTTP:\/\/beispiel\.test"/);
  for (const dest of ["../README.md", "bilder/x.html", "/api/session", "./fehlt.md#abschnitt"])
    assert.equal(md(`[a](${dest})`), "<p>a</p>", "führt nicht aus der App: " + dest);
  assert.equal(md("[a](#häufige-probleme)"), '<p><a href="#hilfe-häufige-probleme">a</a></p>');
  for (const dest of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "vbscript:x",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "mailto:a@b.test",
    "//evil.test/x",
    "\\\\evil.test",
    "/\\evil.test",
    "http:evil.test",
    "java\u0001script:alert(1)",
  ])
    assert.equal(md(`[Text](${dest})`), "<p>Text</p>", dest);
  // Keine Link-Syntax: Leerraum im Ziel; bleibt sichtbarer Text.
  assert.doesNotMatch(md("[a](java\tscript:alert(1))"), /<a /);
  assert.doesNotMatch(md("[a](javascript:alert(1) \"t\")"), /<a /);
  assert.equal(md("[a](java&#115;cript:alert(1))"), "<p>a</p>", "Entitäten werden nicht aufgelöst");
  const quoted = md('[a](https://beispiel.test/"onmouseover="alert(1))');
  assert.doesNotMatch(quoted, /" onmouseover|"onmouseover/);
  assert.equal(md("[[a](https://x.test)](https://y.test)").match(/<a /g).length, 1, "keine Links in Links");
});

test("Markdown: Bilder nur aus /help/bilder/", () => {
  assert.equal(
    md("![Editor](../bilder/screens/02-editor.jpg)"),
    '<p><img src="/help/bilder/screens/02-editor.jpg" alt="Editor"></p>',
  );
  assert.match(md("![a](/help/bilder/a.webp)"), /src="\/help\/bilder\/a\.webp"/);
  for (const src of [
    "https://evil.test/a.jpg",
    "//evil.test/a.jpg",
    "data:image/svg+xml,x",
    "javascript:alert(1)",
    "/api/session",
    "../bilder/../../server.mjs",
    "../bilder/../x.jpg",
    "/help/bilder/%2e%2e/x.jpg",
    "../bilder/x.svg",
    "../bilder/.versteckt.jpg",
    "bilder/a.jpg",
  ])
    assert.equal(md(`![Beschreibung](${src})`), "<p>Beschreibung</p>", src);
});

test("Links zwischen Anleitungen bleiben im Panel", () => {
  const files = new Map([["02-erster-rundgang.md", "erster-rundgang"]]);
  assert.equal(
    markdownToHtml("[a](02-erster-rundgang.md#schritte)", { files }),
    '<p><a href="#hilfe-schritte" data-help-id="erster-rundgang" data-help-anchor="schritte">a</a></p>',
  );
});

test("Kopfdaten: jede Anleitung vollständig, IDs eindeutig", async () => {
  const seen = new Set();
  for (const { file, meta } of await loadGuides()) {
    assert.match(file, /^\d\d-[a-z0-9-]+\.md$/);
    assert.ok(meta.titel, file + ": titel");
    assert.match(meta["app-hilfe-id"] ?? "", /^[a-z0-9-]+$/, file + ": app-hilfe-id");
    assert.match(meta["gilt-ab-version"] ?? "", /^\d+\.\d+\.\d+$/, file + ": gilt-ab-version");
    assert.match(meta["zuletzt-geprüft"] ?? "", /^\d{4}-\d{2}-\d{2}$/, file + ": zuletzt-geprüft");
    assert.ok(!seen.has(meta["app-hilfe-id"]), file + ": doppelte ID");
    seen.add(meta["app-hilfe-id"]);
  }
  assert.ok(seen.size >= 11);
});

test("Jede app-hilfe-id existiert in der App und umgekehrt", async () => {
  const docIds = (await loadGuides()).map((g) => g.meta["app-hilfe-id"]).sort();
  const topics = HELP_TOPICS.flatMap(([, ids]) => ids);
  assert.equal(new Set(topics).size, topics.length, "Inhaltsverzeichnis ohne Dopplungen");
  assert.deepEqual([...topics].sort(), docIds);

  const calls = helpCalls(await appSources());
  assert.ok(calls.length >= 5, "Kontextlinks gefunden");
  const help = await createHelp(path.join(root, "docs"));
  for (const [id, anchor] of calls) {
    assert.ok(docIds.includes(id), "Unbekannte Hilfe-ID: " + id);
    if (anchor) assert.ok(help.page(id).html.includes(`id="hilfe-${anchor}"`), `Abschnitt fehlt: ${id}#${anchor}`);
  }
});

test("Anleitungen: Links und Bilder zeigen auf Vorhandenes", async () => {
  const docs = await loadGuides();
  const help = await createHelp(path.join(root, "docs"));
  for (const { file, body, meta } of docs) {
    const html = help.page(meta["app-hilfe-id"]).html;
    for (const [, src] of html.matchAll(/<img src="([^"]+)"/g)) {
      const image = await help.image(src.replace("/help/bilder/", "").split("/"));
      assert.ok(image, `${file}: Bild fehlt: ${src}`);
    }
    assert.equal(
      (html.match(/<img /g) ?? []).length,
      (body.match(/!\[/g) ?? []).length,
      file + ": jedes Bild wird angezeigt",
    );
    for (const [, id, anchor] of html.matchAll(/data-help-id="([^"]+)"(?: data-help-anchor="([^"]+)")?/g)) {
      assert.ok(help.page(id), `${file}: Ziel fehlt: ${id}`);
      if (anchor) assert.ok(help.page(id).html.includes(`id="hilfe-${anchor}"`), `${file}: ${id}#${anchor}`);
    }
    for (const [, target] of html.matchAll(/<a href="([^"]+)"/g))
      assert.match(target, /^(#hilfe-|https?:\/\/)/, `${file}: toter relativer Link: ${target}`);
    for (const [, target] of html.matchAll(/<a href="#(hilfe-[^"]*)">/g))
      assert.ok(html.includes(`id="${target}"`), `${file}: ${target}`);
    for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) {
      assert.match(tag, /^<(h[2-6]|p|ul|ol|li|a|img|code|pre|strong|em|blockquote|hr|div|table|thead|tbody|tr|th|td)[\s>]/, file + ": " + tag);
      assert.doesNotMatch(tag, /\sstyle=|\son[a-z]+=/i, file + ": " + tag);
    }
  }
});

test("Docker-Image enthält Hilfe und Anleitungen, Hilfe-Oberfläche bleibt Verwaltung", async () => {
  const dockerfile = await readFile(path.join(root, "Dockerfile"), "utf8");
  assert.match(dockerfile, /COPY [^\n]*\bhelp\.mjs\b/);
  assert.match(dockerfile, /COPY [^\n]*docs\/anleitungen \.\/docs\/anleitungen/);
  assert.match(dockerfile, /COPY [^\n]*docs\/bilder \.\/docs\/bilder/);
  const ignored = await readFile(path.join(root, ".dockerignore"), "utf8");
  assert.doesNotMatch(ignored, /^docs/m);
  assert.doesNotMatch(await readFile(path.join(root, "public/viewer.js"), "utf8"), /help-ui/);
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  // Einzige Laufzeit-Abhängigkeit, Begründung in design/ABWEICHUNGEN.md (Phase 6).
  assert.deepEqual(Object.keys(pkg.dependencies), ["ssh2"], "keine weiteren Laufzeit-Abhängigkeiten");
  // Das Skript für die Bildschirmfotos braucht den internen Prototyp und fehlt im öffentlichen Export.
  if (await access(path.join(root, "design")).then(() => true, () => false)) {
    assert.equal(pkg.scripts["docs:screens"], "node scripts/docs-screens.mjs");
    await access(path.join(root, "scripts/docs-screens.mjs"));
  }
});

test("DOCS_URL: nur http(s) ohne Zugangsdaten", async () => {
  assert.equal(parseDocsUrl(""), "");
  assert.equal(parseDocsUrl(undefined), "");
  assert.equal(parseDocsUrl("https://git.beispiel.test/o/r/src/branch/main/docs/"), "https://git.beispiel.test/o/r/src/branch/main/docs");
  for (const value of ["javascript:alert(1)", "keine adresse", "ftp://x.test", "https://a:b@x.test", "https://x.test/?a=1"])
    assert.throws(() => parseDocsUrl(value), /DOCS_URL/, value);
  const failed = await expectStartFailure({ DOCS_URL: "javascript:alert(1)" });
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /DOCS_URL/);
});

test("Hilfe nur auf dem Verwaltungs-Port hinter der Anmeldung", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-help-"));
  const server = await startServer({
    DATA_DIR: dir,
    PUBLIC_PORT: "0",
    ADMIN_PORT: "0",
    DOCS_URL: "https://git.beispiel.test/o/r/src/branch/main/docs",
  });
  const image = "/help/bilder/screens/01-uebersicht.jpg";
  try {
    const pub = server.base("public"),
      admin = server.base("admin");
    for (const route of ["/api/help", "/api/help/aufnahmen", image, "/help-ui.js"]) {
      assert.equal((await fetch(pub + route)).status, 404, "öffentlich: " + route);
      assert.equal((await fetch(admin + route)).status, 401, "ohne Anmeldung: " + route);
    }
    const auth = await login(admin);
    const headers = { cookie: auth.cookie };
    assert.equal((await fetch(pub + "/api/help/aufnahmen", { headers })).status, 404, "auch mit Sitzung nicht öffentlich");
    assert.equal((await fetch(pub + image, { headers })).status, 404);

    const page = await fetch(admin + "/api/help/aufnahmen", { headers });
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /application\/json/);
    assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
    assert.doesNotMatch(page.headers.get("content-security-policy"), /unsafe-inline/);
    const doc = await page.json();
    assert.equal(doc.titel, "Aufnahmen vorbereiten");
    assert.equal(doc.geprueft.length, 10);
    assert.match(doc.html, /id="hilfe-so-nehmen-sie-auf"/);
    assert.match(doc.html, /src="\/help\/bilder\/screens\//);
    assert.doesNotMatch(doc.html, /<h1/, "Titel zeigt das Panel selbst");
    assert.equal(doc.forgejoUrl, "https://git.beispiel.test/o/r/src/branch/main/docs/anleitungen/01-aufnahmen.md");

    const list = await (await fetch(admin + "/api/help", { headers })).json();
    assert.equal(list.items.length, (await loadGuides()).length);
    assert.equal(list.forgejoUrl, "https://git.beispiel.test/o/r/src/branch/main/docs");

    const picture = await fetch(admin + image, { headers });
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get("content-type"), "image/jpeg");
    assert.equal(picture.headers.get("x-content-type-options"), "nosniff");
    assert.ok((await picture.arrayBuffer()).byteLength > 1000);
    assert.equal((await fetch(admin + "/help-ui.js", { headers })).status, 200);

    for (const route of [
      "/api/help/gibt-es-nicht",
      "/api/help/__proto__",
      "/api/help/constructor",
      "/api/help/..%2f..%2fserver",
      "/api/help/%2e%2e%2fserver.mjs",
      "/api/help/01-aufnahmen.md",
      "/api/help/aufnahmen/weiter",
      "/help/bilder",
      "/help/bilder/screens",
      "/help/bilder/fehlt.jpg",
      "/help/bilder/..%2f..%2fserver.mjs",
      "/help/bilder/%2e%2e/%2e%2e/server.mjs",
      "/help/bilder/screens/..%2f..%2fanleitungen%2f01-aufnahmen.md",
      "/help/bilder/screens/.versteckt.jpg",
      "/help/anleitungen/01-aufnahmen.md",
    ]) {
      const r = await fetch(admin + route, { headers });
      assert.equal(r.status, 404, route);
      assert.doesNotMatch(await r.text(), /createHelp|titel:/, route);
    }
    const post = await fetch(admin + "/api/help/aufnahmen", {
      method: "POST",
      headers: { ...headers, "X-CSRF-Token": auth.csrfToken, Origin: admin },
    });
    assert.equal(post.status, 405);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Ohne DOCS_URL kein Link nach Forgejo", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "helios-help-"));
  const server = await startServer({
    DATA_DIR: dir,
    NODE_ENV: "development",
    EDITOR_PASSWORD: "",
    DOCS_URL: undefined,
  });
  try {
    const base = server.base("combined");
    assert.equal((await (await fetch(base + "/api/help/aufnahmen")).json()).forgejoUrl, undefined);
    assert.equal((await (await fetch(base + "/api/help")).json()).forgejoUrl, undefined);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
