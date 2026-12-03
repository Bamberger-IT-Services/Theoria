// Hilfe-Panel (nur Verwaltung): Anleitungen aus GET /api/help/:id, rechts auf dem
// Desktop, als Sheet auf dem Smartphone. Ein modaler <dialog>, weil Kontextlinks auch
// in anderen Dialogen stehen: Nur so liegt das Panel darüber, Esc schließt nur die
// Hilfe, und der Fokus kehrt von selbst zum Link zurück.
import { icon } from "./icons.js";

/** Inhaltsverzeichnis wie docs/README.md; test/help.test.mjs gleicht es mit den Dateien ab. */
export const HELP_TOPICS = [
  ["Für Verwalter", ["aufnahmen", "erster-rundgang", "ki-zuordnung", "webserver-von-null", "teilen-einbetten", "darstellung"]],
  ["Für Webmaster", ["paket-webhosting", "paket-nginx"]],
  ["Für Administratoren", ["installation-eigenstaendig", "betrieb-proxy", "ki-einrichten", "ziel-sftp"]],
  ["Für Entwickler", ["helios-integration"]],
];

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const iconButton = (name, label, cls, fn) => {
  const b = el("button", null, cls);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(icon(name, 18));
  b.onclick = fn;
  return b;
};

let panel = null;

// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
async function load(url) {
  const response = await fetch(BASE + url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || "Die Hilfe ist gerade nicht erreichbar.");
  return data;
}

function forgejoLink(url) {
  const a = el("a", null, "help-forgejo");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.append("Auf Forgejo öffnen", icon("external", 14));
  return a;
}

function setFooter(p, text, url) {
  p.foot.replaceChildren();
  if (text) p.foot.append(el("span", text));
  if (url) p.foot.append(forgejoLink(url));
  p.foot.hidden = !text && !url;
}

/** Sprung zum Abschnitt. Bilder darüber schieben ihn beim Laden weg, also nachführen, bis jemand scrollt. */
function reveal(p, anchor) {
  p.settle?.abort();
  const target = anchor && p.content.querySelector("#" + CSS.escape("hilfe-" + anchor));
  if (!target) {
    p.body.scrollTop = 0;
    p.body.focus({ preventScroll: true });
    return;
  }
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
  const settle = (p.settle = new AbortController());
  for (const event of ["wheel", "touchmove", "keydown", "pointerdown"])
    p.body.addEventListener(event, () => settle.abort(), { signal: settle.signal, passive: true });
  for (const image of p.content.querySelectorAll("img"))
    if (!image.complete)
      image.addEventListener("load", () => target.scrollIntoView({ block: "start" }), { signal: settle.signal });
}

function renderOverview(p, data) {
  const titles = new Map(data.items.map((item) => [item.id, item.titel]));
  p.title.textContent = "Hilfe";
  p.content.replaceChildren();
  for (const [group, ids] of HELP_TOPICS) {
    const list = el("ul", null, "help-index");
    for (const id of ids.filter((i) => titles.has(i))) {
      const item = el("li"),
        link = el("button", titles.get(id));
      link.type = "button";
      link.onclick = () => go(p, { id });
      item.append(link);
      list.append(item);
    }
    if (list.children.length) p.content.append(el("h2", group), list);
  }
  setFooter(p, "", data.forgejoUrl);
}

function renderPage(p, data) {
  p.title.textContent = data.titel;
  // Der Server erzeugt nur erlaubte Elemente und escaped alles andere (help.mjs).
  p.content.innerHTML = data.html;
  const date = data.geprueft.split("-").reverse().join(".");
  const facts = [data.version && "Gilt ab Version " + data.version, date && "Geprüft am " + date];
  setFooter(p, facts.filter(Boolean).join(" · "), data.forgejoUrl);
}

/** Zeigt die Übersicht (ohne id) oder eine Anleitung; eine spätere Anfrage gewinnt. */
async function show(p, { id, anchor } = {}) {
  const request = ++p.request;
  // Zurück-Knopf und Text verschwinden gleich: Der Fokus bleibt im Panel.
  p.body.focus({ preventScroll: true });
  p.place = { id, anchor };
  p.back.hidden = !id;
  p.body.setAttribute("aria-busy", "true");
  p.content.replaceChildren(el("p", "Wird geladen …", "muted"));
  setFooter(p);
  try {
    const data = await load(id ? "/api/help/" + encodeURIComponent(id) : "/api/help");
    if (request !== p.request) return;
    if (id) renderPage(p, data);
    else renderOverview(p, data);
    reveal(p, anchor);
  } catch (e) {
    if (request !== p.request) return;
    const message = el("p", e.message, "dialog-error"),
      again = el("button", "Erneut versuchen", "btn btn-secondary");
    message.setAttribute("role", "alert");
    again.type = "button";
    again.onclick = () => show(p, { id, anchor });
    p.content.replaceChildren(message, again);
    again.focus();
  } finally {
    if (request === p.request) p.body.removeAttribute("aria-busy");
  }
}

function go(p, place) {
  p.trail.push(p.place);
  return show(p, place);
}

function contentClick(p, e) {
  const link = e.target.closest?.("a");
  if (!link) return;
  if (link.dataset.helpId) {
    e.preventDefault();
    go(p, { id: link.dataset.helpId, anchor: link.dataset.helpAnchor });
  } else if (link.getAttribute("href")?.startsWith("#hilfe-")) {
    e.preventDefault();
    reveal(p, link.getAttribute("href").slice("#hilfe-".length));
  }
}

function createPanel() {
  const dialog = el("dialog", null, "help-panel"),
    head = el("header", null, "help-head"),
    title = el("h1"),
    body = el("div", null, "help-body"),
    content = el("div", null, "help-content"),
    foot = el("footer", null, "help-foot");
  const p = { dialog, title, body, content, foot, request: 0, trail: [], place: {} };
  title.id = "help-title";
  dialog.setAttribute("aria-labelledby", title.id);
  body.tabIndex = 0; // Pfeiltasten scrollen, auch wenn nichts Fokussierbares im Text steht
  p.back = iconButton("arrow-left", "Zurück", "help-icon", () => show(p, p.trail.pop()));
  head.append(p.back, title, iconButton("x", "Hilfe schließen", "help-icon", () => dialog.close()));
  body.append(content);
  dialog.append(head, body, foot);
  content.onclick = (e) => contentClick(p, e);
  // Abdunklung schließt, aber nicht, wenn eine Textmarkierung dort endet.
  let pressed = null;
  dialog.onpointerdown = (e) => (pressed = e.target);
  dialog.onclick = (e) => {
    if (e.target === dialog && pressed === dialog) dialog.close();
  };
  dialog.onclose = () => {
    p.request++;
    p.settle?.abort();
    dialog.remove();
    panel = null;
  };
  document.body.append(dialog);
  dialog.showModal();
  return p;
}

/** Öffnet die Hilfe: ohne id die Übersicht, sonst die Anleitung, optional am Abschnitt. */
export function openHelp(id, anchor) {
  panel ??= createPanel();
  panel.trail = [];
  return show(panel, { id, anchor });
}

/** Kontextlink zu einer Anleitung; label ersetzt „Anleitung“, anchor springt zum Abschnitt. */
export function helpLink(id, { label = "Anleitung", anchor } = {}) {
  const b = el("button", null, "help-link");
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("help", 14), label);
  b.onclick = () => openHelp(id, anchor);
  return b;
}
