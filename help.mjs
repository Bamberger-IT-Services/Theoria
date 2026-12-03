// Anleitungen aus docs/anleitungen/*.md als bereinigtes HTML (Hilfe-Panel, nur Verwaltung).
// Eigener Wandler für die Teilmenge, die die Anleitungen nutzen: Alles, was nicht
// ausdrücklich erzeugt wird, kommt escaped an, rohes HTML also nur als Text.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const IMAGE_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const PATH_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,80}$/i;
const DOC_FILE = /^\d\d-[a-z0-9-]+\.md$/;
const DOC_ID = /^[a-z0-9-]+$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([a-z0-9_+-]*)[ \t]*$/i;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;
const QUOTE = /^ {0,3}> ?/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (text) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** Prüft einen Pfad unter docs/bilder/: nur einfache Namen, nur Bildendungen. */
const imageParts = (parts) =>
  parts.length > 0 &&
  parts.length <= 4 &&
  parts.every((p) => PATH_SEGMENT.test(p)) &&
  Object.hasOwn(IMAGE_TYPES, path.extname(parts.at(-1)).toLowerCase());

function imageUrl(src) {
  const rest = /^(?:\.\.\/bilder\/|\/help\/bilder\/)(.+)$/.exec(src)?.[1];
  const parts = rest?.split("/");
  return parts && imageParts(parts) ? "/help/bilder/" + parts.join("/") : null;
}

/** Attribute eines Links oder null: nur http(s), Sprungmarken und andere Anleitungen. */
function linkAttributes(dest, ctx) {
  if (/[\s\\\u0000-\u001f\u007f]/.test(dest) || dest.startsWith("//")) return null;
  if (/^https?:\/\/[^/]/i.test(dest))
    return `href="${esc(dest)}" target="_blank" rel="noopener noreferrer"`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(dest)) return null;
  const [file, hash = ""] = dest.split("#");
  let anchor = hash;
  try {
    anchor = decodeURIComponent(hash);
  } catch {
    // Ungültige Prozentfolge: bleibt als Text in der Sprungmarke.
  }
  if (!file) return `href="#hilfe-${esc(anchor)}"`;
  const id = ctx.files.get(file.replace(/^\.\//, ""));
  // Andere relative Ziele gibt es nur im Repository, in der App führten sie aus ihr heraus.
  if (!id) return null;
  // Link auf eine andere Anleitung: bleibt im Panel (help-ui.js).
  return (
    `href="#hilfe-${esc(anchor)}" data-help-id="${esc(id)}"` +
    (anchor ? ` data-help-anchor="${esc(anchor)}"` : "")
  );
}

/** Ende eines Code-Abschnitts ab Backticks an Position i, sonst -1. */
function codeEnd(text, i) {
  let size = 0;
  while (text[i + size] === "`") size++;
  for (let j = i + size; j < text.length; ) {
    if (text[j] !== "`") {
      j++;
      continue;
    }
    let run = 0;
    while (text[j + run] === "`") run++;
    if (run === size) return j;
    j += run;
  }
  return -1;
}

/** Sucht `[Text](Ziel)` ab der öffnenden Klammer; null, wenn es keiner ist. */
function linkAt(text, open) {
  let depth = 0,
    close = -1;
  for (let i = open; i < text.length && close < 0; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "`") {
      const end = codeEnd(text, i);
      if (end >= 0) i = end;
    } else if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) close = i;
  }
  if (close < 0 || text[close + 1] !== "(") return null;
  let parens = 0;
  for (let i = close + 1; i < text.length; i++) {
    if (text[i] === "(") parens++;
    else if (text[i] === ")" && --parens === 0)
      return { label: text.slice(open + 1, close), dest: text.slice(close + 2, i), end: i + 1 };
    else if (/\s/.test(text[i])) return null;
  }
  return null;
}

/** Schließendes `*` oder `**` ab from, sonst -1. Leerraum innen öffnet oder schließt nicht. */
function emphasisEnd(text, from, size) {
  if (from >= text.length || /\s/.test(text[from])) return -1;
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "`") {
      const end = codeEnd(text, i);
      if (end >= 0) i = end;
    } else if (text[i] === "*") {
      let run = 1;
      while (text[i + run] === "*") run++;
      if ((size === 2 ? run >= 2 : run === 1) && !/\s/.test(text[i - 1])) return i;
      i += run - 1;
    }
  }
  return -1;
}

function inline(text, ctx, inLink = false) {
  let out = "",
    i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? "")) {
      out += esc(text[i + 1]);
      i += 2;
    } else if (c === "`") {
      const end = codeEnd(text, i);
      let size = 0;
      while (text[i + size] === "`") size++;
      if (end >= 0) out += `<code>${esc(text.slice(i + size, end).trim())}</code>`;
      else out += esc(text.slice(i, i + size));
      i = end >= 0 ? end + size : i + size;
    } else if ((c === "!" && text[i + 1] === "[") || c === "[") {
      const image = c === "!",
        link = linkAt(text, image ? i + 1 : i);
      if (!link) {
        out += esc(c);
        i++;
      } else if (image) {
        const src = imageUrl(link.dest);
        out += src ? `<img src="${esc(src)}" alt="${esc(link.label)}">` : esc(link.label);
        i = link.end;
      } else {
        const label = inline(link.label, ctx, true),
          attributes = inLink ? null : linkAttributes(link.dest, ctx);
        out += attributes ? `<a ${attributes}>${label}</a>` : label;
        i = link.end;
      }
    } else if (c === "*") {
      const size = text[i + 1] === "*" ? 2 : 1,
        end = emphasisEnd(text, i + size, size);
      if (end < 0) {
        out += esc(text.slice(i, i + size));
        i += size;
      } else {
        const tag = size === 2 ? "strong" : "em";
        out += `<${tag}>${inline(text.slice(i + size, end), ctx, inLink)}</${tag}>`;
        i = end + size;
      }
    } else {
      out += esc(c);
      i++;
    }
  }
  return out;
}

/** Sprungmarke wie auf Forgejo: klein, nur Buchstaben, Ziffern, Bindestriche. */
function slug(html, ctx) {
  const base = html
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z0-9#]+;/gi, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .trim()
    .replace(/ /g, "-");
  const seen = ctx.slugs.get(base) || 0;
  ctx.slugs.set(base, seen + 1);
  return seen ? base + "-" + seen : base;
}

function tableCells(line) {
  const cells = [];
  let cell = "";
  const text = line.trim().replace(/^\|/, "");
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (text[i] === "|") {
      cells.push(cell);
      cell = "";
    } else cell += text[i];
  }
  if (cell.trim()) cells.push(cell);
  return cells.map((c) => c.trim());
}

const tableStart = (lines, i) =>
  lines[i].includes("|") &&
  i + 1 < lines.length &&
  lines[i + 1].includes("-") &&
  TABLE_RULE.test(lines[i + 1]);

const startsBlock = (line) =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

const indentOf = (line) => /^ */.exec(line)[0].length;

function listAt(lines, start, ctx) {
  const first = ITEM.exec(lines[start]),
    ordered = /\d/.test(first[2]),
    items = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || RULE.test(lines[i]) || /\d/.test(m[2]) !== ordered) break;
    const offset = m[1].length + m[2].length + m[3].length,
      body = [m[4]];
    i++;
    while (i < lines.length) {
      if (!lines[i].trim()) {
        let next = i;
        while (next < lines.length && !lines[next].trim()) next++;
        if (next === lines.length || indentOf(lines[next]) < offset) break;
        body.push(...Array(next - i).fill(""));
        i = next;
      } else if (indentOf(lines[i]) >= offset) body.push(lines[i++].slice(offset));
      else if (startsBlock(lines[i])) break;
      else body.push(lines[i++].trim());
    }
    items.push(body);
    let next = i;
    while (next < lines.length && !lines[next].trim()) next++;
    if (next === lines.length || !ITEM.test(lines[next])) break;
    i = next;
  }
  const html = items
    .map((body) => `<li>${blocks(body, ctx, !body.some((l) => !l.trim()))}</li>`)
    .join("");
  const number = parseInt(first[2], 10);
  const tag = ordered ? (number !== 1 ? `ol start="${number}"` : "ol") : "ul";
  return { html: `<${tag}>${html}</${ordered ? "ol" : "ul"}>`, next: i };
}

function tableAt(lines, start, ctx) {
  const cellHtml = (tag, cell) => `<${tag}>${inline(cell, ctx)}</${tag}>`;
  const head = tableCells(lines[start]);
  let i = start + 2,
    rows = "";
  while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
    const cells = tableCells(lines[i++]);
    rows += `<tr>${head.map((_, n) => cellHtml("td", cells[n] ?? "")).join("")}</tr>`;
  }
  const html =
    `<div class="help-table" tabindex="0"><table><thead><tr>${head.map((c) => cellHtml("th", c)).join("")}</tr></thead>` +
    `<tbody>${rows}</tbody></table></div>`;
  return { html, next: i };
}

/** Wandelt Zeilen in Blöcke; tight lässt Absätze (in engen Listen) ohne <p>. */
function blocks(lines, ctx, tight = false) {
  let out = "",
    i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const code = [];
      i++;
      while (
        i < lines.length &&
        !(lines[i].trim().startsWith(fence[1]) && !lines[i].trim().replace(/^[`~]+/, ""))
      )
        code.push(lines[i++]);
      i++;
      out += `<pre><code>${esc(code.join("\n"))}</code></pre>`;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length,
        html = inline(heading[2], ctx);
      out += `<h${level} id="hilfe-${esc(slug(html, ctx))}">${html}</h${level}>`;
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out += "<hr>";
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const quote = [];
      while (i < lines.length && QUOTE.test(lines[i])) quote.push(lines[i++].replace(QUOTE, ""));
      out += `<blockquote>${blocks(quote, ctx)}</blockquote>`;
      continue;
    }
    if (ITEM.test(line) || tableStart(lines, i)) {
      const part = ITEM.test(line) ? listAt(lines, i, ctx) : tableAt(lines, i, ctx);
      out += part.html;
      i = part.next;
      continue;
    }
    const text = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i]) && !tableStart(lines, i))
      text.push(lines[i++].trim());
    const html = inline(text.join("\n"), ctx);
    out += tight ? html : `<p>${html}</p>`;
  }
  return out;
}

/** Markdown nach HTML. files: Dateiname → Hilfe-ID für Links zwischen Anleitungen. */
export function markdownToHtml(markdown, { files = new Map() } = {}) {
  const lines = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .split("\n");
  return blocks(lines, { files, slugs: new Map() });
}

/** Trennt Kopfdaten und Text. Die erste Überschrift ist der Titel, das Panel zeigt ihn selbst. */
export function parseDoc(text) {
  const source = text.replace(/\r\n?/g, "\n");
  const head = /^---\n([\s\S]*?)\n---\n/.exec(source);
  const meta = {};
  for (const line of head?.[1].split("\n") ?? []) {
    const m = /^([^:\s]+):\s*(.*)$/.exec(line);
    if (m) meta[m[1]] = m[2].trim();
  }
  const body = source.slice(head ? head[0].length : 0).replace(/^\s*# .*\n/, "");
  return { meta, body };
}

/** DOCS_URL: Adresse von docs/ auf Forgejo; leer = kein Link im Panel. */
export function parseDocsUrl(value) {
  if (!value) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("DOCS_URL enthält keine gültige Adresse.");
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error("DOCS_URL muss eine http(s)-Adresse ohne Zugangsdaten und Parameter sein.");
  return url.href.replace(/\/+$/, "");
}

/** Liest die Anleitungen einmal beim Start: Abfragen gehen nur gegen diese Liste. */
export async function createHelp(dir, { docsUrl = "" } = {}) {
  const guides = path.join(dir, "anleitungen");
  const names = await readdir(guides).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const sources = [],
    files = new Map();
  for (const file of names.filter((n) => DOC_FILE.test(n)).sort()) {
    const doc = parseDoc(await readFile(path.join(guides, file), "utf8")),
      id = doc.meta["app-hilfe-id"];
    if (!id || !DOC_ID.test(id)) continue;
    sources.push({ ...doc, id, file });
    files.set(file, id);
  }
  const pages = new Map(
    sources.map(({ id, file, meta, body }) => [
      id,
      {
        id,
        titel: meta.titel || id,
        version: meta["gilt-ab-version"] || "",
        geprueft: meta["zuletzt-geprüft"] || "",
        html: markdownToHtml(body, { files }),
        ...(docsUrl ? { forgejoUrl: docsUrl + "/anleitungen/" + file } : {}),
      },
    ]),
  );
  return {
    list: () => ({
      items: [...pages.values()].map(({ id, titel }) => ({ id, titel })),
      ...(docsUrl ? { forgejoUrl: docsUrl } : {}),
    }),
    page: (id) => pages.get(id) ?? null,
    /** Bild unter docs/bilder/ oder null; parts sind die Pfadteile nach /help/bilder/. */
    async image(parts) {
      if (!imageParts(parts)) return null;
      const content = await readFile(path.join(dir, "bilder", ...parts)).catch((e) => {
        if (e.code === "ENOENT" || e.code === "EISDIR" || e.code === "ENOTDIR") return null;
        throw e;
      });
      return content && { content, type: IMAGE_TYPES[path.extname(parts.at(-1)).toLowerCase()] };
    },
  };
}
