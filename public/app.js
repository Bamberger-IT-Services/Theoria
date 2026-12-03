import {
  panoramaThumb,
  readPanorama,
} from "./panorama-import.js";
import { aiSettingsDialog, aiAssignmentDialog, reviewBar, reviewCard } from "./ai-ui.js";
import {
  addFloor,
  addReverse,
  addRoom,
  canPlace,
  moveToFloor,
  placementOf,
  restorePlacement,
  saveRejected,
  boundUndo,
  deleteHotspot,
  draftPayload,
  nearestTarget,
  normalizeYaw,
  publicationState,
  publishBlockers,
  publishWarnings,
  MAX_FLOORS,
  MAX_ROOMS,
  removeFloor,
  removeReverse,
  removeRoom,
  removeScene,
  restoreFloor,
  restoreHotspots,
  restoreRoom,
  saveFailure,
  saveUntilClean,
} from "./project-state.js";
import { panorama } from "./pano.js";
import { FONTS, LOOKS, calibrationOffset, floorIdOf, offsetOf, sceneGroups, viewCone } from "./tour-logic.js";
import { renderTour } from "./viewer.js";
import { appearanceDialog } from "./appearance-ui.js";
import { icon, planCone } from "./icons.js";
import { helpLink, openHelp } from "./help-ui.js";
import { loadShareInfo, publicLink, publishTargets, shareDialog, targetCopyChoice, unpublishNotice, unpublishTarget } from "./share-ui.js";
import { targetsDialog } from "./targets-ui.js";
const context = new URLSearchParams(location.search);
// Helios-Kontext aus optionalen Aufrufparametern: nur Klartext, gekürzt, per textContent ausgegeben.
const contextText = (key) =>
  (context.get(key) || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const embedded = context.get("embed") === "1";
const unitName = contextText("unitName").replace(/^Einheit\s+/i, "");
const unitLabel = unitName ? "Einheit " + unitName : "";
const objectName = contextText("objectName");
const app = document.querySelector("#app"),
  status = document.querySelector("#status");
let project,
  current,
  viewer,
  preview = false,
  placing = false, // aktives Werkzeug: "nav", "info" oder false
  calibrating = null, // Kalibrierung: { step: 1 } oder { step: 2, yaw }
  floorId = null, // im Grundriss gezeigtes Geschoss
  kiReview = null, // offene KI-Prüfung im Grundriss
  floorEditing = false,
  lastView = null,
  dirty = false;
let ed = null; // Bausteine des Editors, solange er im Dokument steht
let hotspotId = null;
let planUndo = null;
let autosaveTimer;
let importing = false;
let importResults = [];
// Speichern: status für den Kopf, failure für die Fehlerleiste, revision zählt Änderungen.
const FIRST_RETRY = 5000,
  LAST_RETRY = 30000;
let saveState = { status: "saved", at: null, failure: null };
let revision = 0,
  saving = null,
  retryTimer,
  retryDelay = FIRST_RETRY;
function setSaveState(next) {
  Object.assign(saveState, next);
  renderSaveState();
}
function changed() {
  dirty = true;
  revision++;
  clearTimeout(autosaveTimer);
  clearTimeout(retryTimer);
  setSaveState({ status: "saving" });
  renderPublishState();
  autosaveTimer = setTimeout(() => save().catch(() => {}), 1200);
}
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
let toastTimer,
  toastOwned = false;
/**
 * Meldung unten mittig: verschwindet nach 4–6 s (Pause bei Zeiger/Fokus), schließbar, optional „Rückgängig“.
 * owned: Die Meldung gehört zum offenen Rundgang und verschwindet mit ihm.
 */
function notice(text, { undo, persist = false, owned = false } = {}) {
  clearTimeout(toastTimer);
  toastOwned = !!text && owned;
  if (!text) {
    status.hidden = true;
    status.replaceChildren();
    return;
  }
  const parts = [el("span", text, "toast-text")];
  if (undo) {
    const b = button("Rückgängig", async () => {
      notice("");
      await undo();
    });
    b.type = "button";
    parts.push(b);
  }
  const close = button(null, () => notice(""), "toast-close");
  close.type = "button";
  close.setAttribute("aria-label", "Meldung schließen");
  close.append(icon("x", 16));
  parts.push(close);
  status.replaceChildren(...parts);
  status.hidden = false;
  const schedule = () => {
    clearTimeout(toastTimer);
    if (!persist) toastTimer = setTimeout(() => notice(""), undo ? 6000 : 4500);
  };
  status.onmouseenter = status.onfocusin = () => clearTimeout(toastTimer);
  status.onmouseleave = status.onfocusout = (e) => {
    if (!status.contains(e.relatedTarget)) schedule();
  };
  schedule();
}
/** Meldung mit „Rückgängig“ für den offenen Rundgang; mit scene zusätzlich für diesen Standort. */
function undoable(text, undo, scene) {
  notice(text, { undo: boundUndo(() => project, scene, undo), owned: true });
}
function button(text, fn, cls) {
  const b = el("button", text, cls);
  b.onclick = async () => {
    try {
      await fn();
    } catch (e) {
      notice(e.message);
    }
  };
  return b;
}
// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
async function api(path, method = "GET", value) {
  const r = await fetch(BASE + "/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(json.error || "Anfrage fehlgeschlagen."), { status: r.status });
  return json;
}
/** Lädt ein Bild hoch und liefert den Verweis für das Projekt. Bilder reisen nie mit dem Entwurf. */
async function uploadImage(blob, target = project) {
  const r = await fetch(`${BASE}/api/projects/${encodeURIComponent(target.id)}/images`, {
    method: "POST",
    headers: { "Content-Type": blob.type },
    body: blob,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(json.error || "Bild konnte nicht hochgeladen werden.");
  return json.image;
}
function saveFailed(e, target) {
  if (project !== target) return;
  const { retry, text: failure } = saveFailure(e);
  setSaveState({ status: "error", failure });
  clearTimeout(retryTimer);
  if (retry) {
    retryTimer = setTimeout(() => save().catch(() => {}), retryDelay);
    retryDelay = Math.min(retryDelay * 2, LAST_RETRY);
  }
}
/** Speichert den Entwurf. Lehnt ab, wenn es nicht geklappt hat; der Kopf zeigt den Stand so oder so. */
async function save() {
  clearTimeout(autosaveTimer);
  clearTimeout(retryTimer);
  while (saving) await saving.catch(() => {});
  const target = project,
    sent = revision;
  if (!target) return;
  setSaveState({ status: "saving" });
  saving = api("projects/" + target.id, "PUT", draftPayload(target));
  try {
    await saving;
  } catch (e) {
    saveFailed(e, target);
    throw e;
  } finally {
    saving = null;
  }
  if (project !== target) return;
  retryDelay = FIRST_RETRY;
  setSaveState({ failure: null });
  if (revision === sent) {
    dirty = false;
    setSaveState({ status: "saved", at: new Date() });
  } else autosaveTimer = setTimeout(() => save().catch(() => {}), 1200);
}
async function load(id, showTour = false) {
  notice("");
  project = await api("projects/" + id);
  project.rooms ||= [];
  project.floors ||= [];
  current = project.scenes[0]?.id;
  floorId = project.scenes[0]?.plan ? floorIdOf(project, project.scenes[0]) : project.floors[0]?.id;
  floorEditing = false;
  calibrating = lastView = null;
  preview = showTour;
  dirty = false;
  ed = null;
  hotspotId = null;
  placing = false;
  planUndo = null;
  importResults = [];
  saveState = { status: "saved", at: project.updatedAt ? new Date(project.updatedAt) : null, failure: null };
  render();
  ensureThumbs(project).catch(() => {});
}
/* ── Rundgangübersicht und Papierkorb ─────────────────────────────────────── */
function formatDay(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === new Date().toDateString()) return "heute";
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}
function iconButton(label, iconName, fn, cls = "btn btn-ghost btn-icon") {
  const b = button(null, fn, cls);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(icon(iconName, 16));
  return b;
}
function labeledButton(text, iconName, fn, cls) {
  const b = button(null, fn, cls);
  b.type = "button";
  if (iconName) b.append(icon(iconName, 15));
  b.append(text);
  return b;
}
async function createTour() {
  const p = await api("projects", "POST", {
    objectId: context.get("objectId") || "",
    unitId: context.get("unitId") || "",
  });
  await load(p.id);
}
function tourCard(p, trash, refresh) {
  const item = el("li"), card = el("article", null, "tour-card");
  const title = el("h2", p.title);
  title.id = "tour-" + p.id;
  card.setAttribute("aria-labelledby", title.id);
  const media = el("div", null, "tour-card-media");
  const noImage = () => {
    const span = el("span", null, "tour-card-noimg");
    span.append(icon("image", 16), "Kein Vorschaubild");
    media.replaceChildren(span);
  };
  if (p.hasPreview) {
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = noImage;
    img.src = `${BASE}/api/projects/${encodeURIComponent(p.id)}/preview?v=${encodeURIComponent(p.updatedAt || "")}`;
    media.append(img);
  } else noImage();
  const tags = el("div", null, "tour-card-tags");
  if (trash) tags.append(el("span", "Im Papierkorb", "tag tag-neutral"));
  else if (p.published) {
    const tag = el("span", null, "tag tag-accent");
    tag.append(icon("globe", 12), "Veröffentlicht");
    tags.append(tag);
    if (p.draftChanged) {
      const changedTag = el("span", "Entwurf geändert", "tag tag-outline");
      changedTag.title = "Der Entwurf weicht vom veröffentlichten Stand ab.";
      tags.append(changedTag);
    }
  } else tags.append(el("span", "Entwurf", "tag tag-neutral"));
  const count = p.sceneCount ?? 0;
  const meta = [
    count === 1 ? "1 Aufnahme" : count + " Aufnahmen",
    ...(p.roomCount ? [p.roomCount === 1 ? "1 Raum" : p.roomCount + " Räume"] : []),
    p.hasFloorplan ? "mit Grundriss" : "ohne Grundriss",
  ].join(" · ");
  const note = trash
    ? "Gelöscht " + (formatDay(p.deletedAt) === "heute" ? "heute" : "am " + formatDay(p.deletedAt)) + (p.published ? " · öffentlicher Link deaktiviert" : "")
    : p.published && !p.draftChanged && p.publishedAt
      ? "Veröffentlicht seit " + formatDay(p.publishedAt)
      : "Zuletzt geändert " + formatDay(p.updatedAt);
  const body = el("div", null, "tour-card-body"), actions = el("div", null, "tour-card-actions");
  if (trash)
    actions.append(labeledButton("Als Entwurf wiederherstellen", "restore", async () => {
      await api("projects/" + p.id + "/restore", "POST");
      await refresh();
      notice(`„${p.title}“ als Entwurf wiederhergestellt.`);
    }, "btn btn-secondary"));
  else
    actions.append(
      labeledButton("Bearbeiten", "pencil", () => load(p.id), "btn btn-secondary"),
      labeledButton("Ansehen", "eye", () => load(p.id, true), "btn btn-ghost"),
      iconButton("In den Papierkorb verschieben", "trash", () => deleteTourDialog(p), "btn btn-ghost btn-quiet btn-icon"),
    );
  body.append(tags, title, el("p", meta, "tour-card-meta"), el("p", note, "tour-card-meta"), actions);
  card.append(media, body);
  item.append(card);
  return item;
}
async function home(trash = false, focus) {
  document.body.classList.remove("tour-mode", "editor-mode");
  viewer?.dispose();
  clearTimeout(autosaveTimer);
  clearTimeout(retryTimer);
  if (toastOwned) notice(""); // eine Meldung der Übersicht, etwa nach dem Löschen, darf den Reiterwechsel überleben
  project = ed = null;
  const filter = new URLSearchParams();
  for (const key of ["objectId", "unitId"])
    if (context.get(key)) filter.set(key, context.get(key));
  const trashFilter = new URLSearchParams(filter);
  trashFilter.set("trash", "1");
  let active = [], deleted = [], error;
  try {
    [active, deleted] = await Promise.all([api("projects?" + filter), api("projects?" + trashFilter)]);
  } catch (e) {
    error = e;
  }
  const projects = trash ? deleted : active;
  const page = el("div", null, "overview");
  const head = el("div", null, "overview-head"), titleBox = el("div", null, "overview-title");
  titleBox.append(el("p", ["Vermarktung", unitLabel].filter(Boolean).join(" · "), "kicker"), el("h1", "3D-Rundgänge"));
  const tabs = el("div", null, "tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Ansicht");
  const tabDefs = [
    { trash: false, text: "Rundgänge", count: active.length },
    { trash: true, text: "Papierkorb", count: deleted.length, icon: "trash" },
  ];
  const tabButtons = tabDefs.map((t) => {
    const b = el("button", null, "btn tab");
    b.type = "button";
    b.id = t.trash ? "tab-trash" : "tab-tours";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(t.trash === trash));
    b.setAttribute("aria-controls", "overview-panel");
    b.tabIndex = t.trash === trash ? 0 : -1;
    if (t.icon) b.append(icon(t.icon, 14));
    b.append(t.text + " ", el("span", `(${t.count})`, "tab-count"));
    b.onclick = () => t.trash !== trash && home(t.trash, "tab").catch((e) => notice(e.message));
    return b;
  });
  tabs.onkeydown = (e) => {
    const target = { ArrowLeft: !trash, ArrowRight: !trash, Home: false, End: true }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    if (target !== trash) home(target, "tab").catch((er) => notice(er.message));
  };
  tabs.append(...tabButtons);
  const headActions = el("div", null, "overview-head-actions");
  if (embedded)
    headActions.append(
      labeledButton("Hilfe", "help", () => openHelp(), "btn btn-ghost"),
      labeledButton("Veröffentlichungsziele", "server", () => targetsDialog(), "btn btn-ghost"),
      labeledButton("KI-Einstellungen", "key", openAiSettings, "btn btn-ghost"),
    );
  headActions.append(tabs, labeledButton("Rundgang anlegen", "plus", createTour, "btn btn-primary btn-lg"));
  head.append(titleBox, headActions);
  const panel = el("section");
  panel.id = "overview-panel";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", trash ? "tab-trash" : "tab-tours");
  if (trash)
    panel.append(el("p", "Gelöschte Rundgänge behalten Bilder und Anfragen. Wiederhergestellte Rundgänge sind zunächst Entwürfe und müssen erneut veröffentlicht werden.", "overview-hint"));
  if (error) {
    const p = el("p", "Die Rundgänge konnten nicht geladen werden: " + error.message, "overview-error");
    p.setAttribute("role", "alert");
    panel.append(p, labeledButton("Erneut versuchen", "refresh", () => home(trash), "btn btn-secondary"));
  } else if (!projects.length && trash) panel.append(el("p", "Der Papierkorb ist leer.", "muted"));
  else if (!projects.length) {
    const empty = el("div", null, "empty-state");
    empty.append(
      icon("globe", 32),
      el("h2", unitLabel ? "Noch keine Rundgänge für diese Einheit" : "Noch keine Rundgänge"),
      el("p", "Lade 360°-Aufnahmen und optional einen Grundriss hoch. Den fertigen Rundgang veröffentlichst du als Link oder bindest ihn auf einer Website ein."),
      labeledButton("Ersten Rundgang anlegen", "plus", createTour, "btn btn-primary btn-lg"),
    );
    panel.append(empty);
  } else {
    const list = el("ul", null, "tour-cards");
    list.setAttribute("aria-label", trash ? "Rundgänge im Papierkorb" : "Rundgänge");
    for (const p of projects) list.append(tourCard(p, trash, () => home(trash, "tab")));
    panel.append(list);
  }
  page.append(head, panel);
  app.replaceChildren(page);
  if (focus === "tab") tabButtons[trash ? 1 : 0].focus();
}
function deleteTourDialog(p) {
  const dialog = el("dialog"), title = el("h2", "Rundgang in den Papierkorb verschieben?");
  title.id = "delete-tour-title";
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.append(title, el("p", `„${p.title}“ wird in den Papierkorb verschoben. Bilder und Anfragen bleiben für die Wiederherstellung erhalten.`));
  if (p.published) {
    const box = el("p", null, "notice-box");
    box.append(icon("alert", 16), el("span", "Der öffentliche Link ist danach nicht mehr verfügbar. Nach dem Wiederherstellen muss der Rundgang erneut veröffentlicht werden."));
    dialog.append(box);
  }
  const copy = p.copy ? targetCopyChoice(p.copy, false) : null;
  if (copy) dialog.append(copy.node);
  const actions = el("div", null, "dialog-actions");
  const cancel = button("Abbrechen", () => dialog.close(), "btn btn-secondary");
  cancel.type = "button";
  const remove = labeledButton("In den Papierkorb verschieben", "trash", async () => {
    remove.disabled = true;
    try {
      await api("projects/" + p.id, "DELETE", copy ? { removeFromTarget: copy.value() } : undefined);
      dialog.close();
      await home(false, "tab");
      notice(`„${p.title}“ in den Papierkorb verschoben.` + (copy && !copy.value() ? " Die Kopie auf dem Webserver bleibt online." : ""), {
        undo: async () => {
          await api("projects/" + p.id + "/restore", "POST");
          await home(false, "tab");
          notice(p.published
            ? `„${p.title}“ wiederhergestellt – als Entwurf, bitte erneut veröffentlichen.`
            : `„${p.title}“ wiederhergestellt.`);
        },
      });
    } finally { remove.disabled = false; }
  }, "btn btn-danger");
  actions.append(cancel, remove);
  dialog.append(actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}
/* ── Editor: Hilfen ───────────────────────────────────────────────────────── */
const currentScene = () => project?.scenes.find((s) => s.id === current);
const selectedHotspot = () => currentScene()?.hotspots.find((h) => h.id === hotspotId);
const sceneNumber = (s) => String(project.scenes.indexOf(s) + 1).padStart(2, "0");
const sceneById = (id) => project.scenes.find((s) => s.id === id);
const currentFloor = () => project.floors.find((f) => f.id === floorId) || project.floors[0] || null;
/** Steht der Standort im gezeigten Geschoss? */
const onFloor = (s, floor = currentFloor()) => !!s?.plan && !!floor && floorIdOf(project, s) === floor.id;
const narrow = () => matchMedia("(max-width: 759.98px)").matches;
const round1 = (value) => Math.round(value * 10) / 10;
const countText = (n, one, many) => n + " " + (n === 1 ? one : many);
/** Führt eine Neuzeichnung aus, ohne dass der Tastaturfokus verloren geht. */
function keepFocus(fn) {
  const id = document.activeElement?.id;
  fn();
  if (id) document.getElementById(id)?.focus({ preventScroll: true });
}
/** Übernimmt eine laufende Eingabe (change feuert beim Verlassen), bevor das Feld ersetzt wird. */
function commitField() {
  const field = document.activeElement;
  if (field?.matches("input, textarea, select")) field.blur();
}
function textField(host, id, label, value, commit, { rows, type = "text", maxLength, required, min, max, step } = {}) {
  const box = el("div", null, "field"),
    l = el("label", label),
    input = el(rows ? "textarea" : "input"),
    error = el("p", label + " darf nicht leer sein.", "field-error");
  input.id = id;
  l.htmlFor = id;
  if (rows) input.rows = rows;
  else input.type = type;
  if (maxLength) input.maxLength = maxLength;
  if (type === "number") Object.assign(input, { min, max, step });
  input.value = value ?? "";
  error.hidden = true;
  let last = input.value;
  input.onchange = () => {
    const next = rows ? input.value : input.value.trim();
    error.hidden = !required || !!next;
    if (required && !next) {
      input.value = last;
      return;
    }
    last = input.value = next;
    commit(next);
  };
  box.append(l, input, error);
  host.append(box);
  return input;
}
function checkField(host, label, value, commit) {
  const l = el("label", null, "check"),
    input = el("input");
  input.type = "checkbox";
  input.checked = !!value;
  input.onchange = () => commit(input.checked);
  l.append(input, el("span", label));
  host.append(l);
  return input;
}
/** Dialog mit Titel und Aktionsleiste; verschwindet beim Schließen aus dem Dokument. */
function openDialog(titleText, cls) {
  const dialog = el("dialog", null, cls),
    title = el("h2", titleText),
    actions = el("div", null, "dialog-actions");
  title.id = crypto.randomUUID();
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.append(title);
  dialog.onclose = () => dialog.remove();
  return {
    dialog,
    actions,
    show(focus) {
      dialog.append(actions);
      document.body.append(dialog);
      dialog.showModal();
      focus?.focus();
    },
  };
}

/* ── Bilder ───────────────────────────────────────────────────────────────── */
async function image(file) {
  if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("Bitte JPEG, PNG oder WebP auswählen.");
  if (file.size > 24 * 1024 * 1024)
    throw Error("Bild zu groß (maximal 24 MB).");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("Die Bilddatei ist beschädigt oder nicht lesbar.");
  });
  bitmap.close();
  return await uploadImage(file);
}
/** Verstecktes Dateifeld in einem label: Die ganze Fläche ist das Klickziel. */
function fileInput(fn, { multiple = false, label } = {}) {
  const input = el("input", null, "visually-hidden");
  input.type = "file";
  input.multiple = multiple;
  input.accept = "image/jpeg,image/png,image/webp";
  input.disabled = importing;
  if (label) input.setAttribute("aria-label", label);
  input.onchange = () => {
    const files = Array.from(input.files);
    input.value = "";
    if (files.length) Promise.resolve(fn(files)).catch((e) => notice(e.message));
  };
  return input;
}
function dropTarget(node, fn) {
  let depth = 0;
  const reset = () => {
    depth = 0;
    node.classList.remove("is-dragover");
  };
  node.ondragenter = (e) => {
    e.preventDefault();
    depth++;
    if (!importing) node.classList.add("is-dragover");
  };
  node.ondragover = (e) => e.preventDefault();
  node.ondragleave = () => {
    if (--depth <= 0) reset();
  };
  node.ondrop = (e) => {
    e.preventDefault();
    reset();
    const files = Array.from(e.dataTransfer.files);
    if (files.length) Promise.resolve(fn(files)).catch((er) => notice(er.message));
  };
}
function fileButton(text, iconName, fn, cls = "btn btn-secondary") {
  const l = el("label", null, cls);
  if (iconName) l.append(icon(iconName, 15));
  l.append(text, fileInput(fn));
  return l;
}

/* ── Hochladen ────────────────────────────────────────────────────────────── */
async function importPanoramas(files) {
  if (importing || !files.length) return;
  commitField();
  importing = true;
  const destination = project;
  importResults = files.map((file) => ({ name: file.name, status: "checking", message: "Wartet auf die Prüfung …", pct: 5 }));
  let first;
  setBusy();
  if (!project.scenes.length) renderPano();
  renderUploads();
  try {
    for (const [index, file] of files.entries()) {
      const row = importResults[index];
      row.message = "Wird geprüft …";
      row.pct = 40;
      renderUploads();
      try {
        if (destination.scenes.length >= 100) throw Error("Maximal 100 Standorte pro Rundgang.");
        const picture = await readPanorama(file);
        row.message = "Wird hochgeladen …";
        row.pct = 70;
        renderUploads();
        const scene = {
          id: crypto.randomUUID(),
          name: file.name.replace(/\.[^.]+$/, "").slice(0, 150).trim() || "Panorama",
          image: await uploadImage(picture, destination),
          thumb: await uploadImage(await panoramaThumb(picture), destination),
          hotspots: [],
          yaw: 0,
          pitch: 0,
        };
        destination.scenes.push(scene);
        first ||= scene.id;
        row.status = "ok";
        row.message = `Übernommen · Standort ${sceneNumber(scene)} angelegt`;
        renderList();
      } catch (error) {
        row.status = "rejected";
        row.message = error.message;
      }
      row.pct = 100;
      renderUploads();
    }
  } finally {
    importing = false;
    setBusy();
  }
  if (project !== destination) return;
  if (first) {
    current = first;
    hotspotId = null;
    changed();
  }
  renderEditor();
  const accepted = importResults.filter((r) => r.status === "ok").length;
  notice(`${accepted} übernommen · ${importResults.length - accepted} abgelehnt`);
  if (first) await save().catch(() => {});
}
function uploadSummary() {
  const n = (status) => importResults.filter((r) => r.status === status).length;
  const parts = [];
  if (n("checking")) parts.push(n("checking") + " in Prüfung");
  parts.push(n("ok") + " übernommen", n("rejected") + " abgelehnt");
  return parts.join(" · ");
}
function renderUploads() {
  const host = ed.uploads;
  host.replaceChildren();
  host.hidden = !importResults.length;
  if (!importResults.length) return;
  const head = el("div", null, "upload-results-head");
  head.append(el("strong", uploadSummary()));
  const hide = button("Ausblenden", () => {
    importResults = [];
    renderUploads();
  }, "btn btn-ghost btn-small");
  hide.type = "button";
  hide.disabled = importing;
  head.append(hide);
  host.append(head);
  const list = el("ul");
  for (const r of importResults) {
    const row = el("li", null, "upload-result");
    row.dataset.status = r.status;
    row.append(icon({ checking: "loader", ok: "check", rejected: "x" }[r.status], 16));
    const text = el("div");
    text.append(el("span", r.name, "upload-result-name"), el("span", r.message, "upload-result-message"));
    if (r.status === "checking") {
      const bar = el("progress");
      bar.max = 100;
      bar.value = r.pct;
      bar.setAttribute("aria-label", "Prüfung von " + r.name);
      text.append(bar);
    }
    row.append(text);
    list.append(row);
  }
  host.append(list);
}
function uploadZone() {
  const zone = el("label", null, "upload-zone"),
    text = el("span");
  text.append(
    el("strong", importing ? "Bilder werden geprüft …" : "360°-Bilder hochladen"),
    el("span", "Klicken oder hierher ziehen · JPEG, PNG, WebP · ca. 2:1 · ab 1024 × 512 px · je Bild ein neuer Standort"),
  );
  zone.append(icon("upload", 20), text, fileInput(importPanoramas, { multiple: true }));
  zone.setAttribute("aria-busy", String(importing));
  dropTarget(zone, importPanoramas);
  return zone;
}
function uploadHero() {
  const zone = el("label", null, "upload-hero"),
    cta = el("span", null, "btn btn-primary btn-lg"),
    steps = el("ol", null, "upload-steps");
  cta.append(icon("upload", 16), importing ? "Bilder werden geprüft …" : "360°-Bilder auswählen");
  for (const [i, text] of ["Panoramen hochladen", "Grundriss hochladen", "Standorte platzieren und verbinden", "Vorschau prüfen, veröffentlichen"].entries()) {
    const step = el("li");
    step.append(el("span", String(i + 1), "upload-step-number"), text);
    steps.append(step);
  }
  zone.append(
    el("span", "Neuer Rundgang", "kicker"),
    el("strong", "Mit 360°-Aufnahmen beginnen", "upload-hero-title"),
    el("span", "Ziehe alle Panoramen der Wohnung auf einmal hierher. Jede Datei wird geprüft und als eigener Aufnahmestandort angelegt.", "upload-hero-text"),
    cta,
    steps,
    fileInput(importPanoramas, { multiple: true, label: "360°-Bilder auswählen" }),
  );
  zone.setAttribute("aria-busy", String(importing));
  dropTarget(zone, importPanoramas);
  return zone;
}
/** Hilfe neben der Upload-Fläche; im leeren Rundgang zusätzlich die Anleitung zum Einstieg. */
function recordingTips(empty = false) {
  const links = el("div", null, "help-links");
  links.append(helpLink("aufnahmen", { label: "Aufnahmetipps", anchor: "so-nimmst-du-auf" }));
  if (empty) links.append(helpLink("erster-rundgang"));
  return links;
}
async function replacePanorama(s, files) {
  const owner = project,
    before = { image: s.image, thumb: s.thumb },
    picture = await readPanorama(files[0]);
  const image = await uploadImage(picture, owner),
    thumb = await uploadImage(await panoramaThumb(picture), owner);
  if (project !== owner) return;
  const apply = ({ image: nextImage, thumb: nextThumb }) => {
    s.image = nextImage;
    if (nextThumb) s.thumb = nextThumb;
    else delete s.thumb;
    changed();
    renderEditor();
  };
  apply({ image, thumb });
  undoable("Panorama übernommen: " + s.name, () => apply(before), s);
}
async function ensureThumbs(target) {
  for (const s of target.scenes) {
    if (project !== target) return;
    if (!s.image || s.thumb) continue;
    // Ältere Rundgänge: Der Verweis reist beim nächsten Speichern mit.
    const source = s.image;
    const thumb = await panoramaThumb(source).then((blob) => uploadImage(blob, target)).catch(() => undefined);
    if (s.image !== source || !thumb) continue;
    s.thumb = thumb;
    document.getElementById("thumb-" + s.id)?.replaceWith(sceneThumb(s));
  }
}

/* ── Standortliste ────────────────────────────────────────────────────────── */
function sceneThumb(s) {
  const box = el("span", null, "scene-thumb");
  box.id = "thumb-" + s.id;
  if (s.thumb) {
    const img = el("img");
    img.src = s.thumb;
    img.alt = "";
    img.width = 64;
    img.height = 32;
    box.append(img);
  } else box.append(icon("image", 14));
  box.append(el("span", sceneNumber(s), "scene-number"));
  return box;
}
function placeStatus(s) {
  if (!s.plan) return { icon: "circle-dashed", text: "Nicht im Grundriss" };
  const id = floorIdOf(project, s),
    floor = project.floors.length > 1 ? project.floors.find((f) => f.id === id) : null,
    where = floor ? " · " + (floor.short || floor.name) : "";
  if (s.planSource === "ai") return { icon: "sparkles", text: "KI-Schätzung" + where };
  return { icon: "map-pin", text: "Im Grundriss" + where };
}
function sceneRow(s) {
  const item = el("li"),
    row = button(null, () => selectScene(s.id), "scene-row"),
    text = el("span", null, "scene-row-text"),
    meta = el("span", null, "scene-row-meta"),
    state = placeStatus(s);
  row.type = "button";
  row.id = "scene-" + s.id;
  if (s.id === current) row.setAttribute("aria-current", "true");
  const passages = s.hotspots.filter((h) => h.type === "nav").length;
  meta.append(icon(state.icon, 12), state.text + " · " + (!s.image ? "kein Panorama" : passages ? countText(passages, "Übergang", "Übergänge") : "keine Übergänge"));
  text.append(el("span", s.name, "scene-row-name"), meta);
  row.append(sceneThumb(s), text);
  item.append(row);
  return item;
}
function addEmptyScene() {
  const s = {
    id: crypto.randomUUID(),
    name: "Standort " + (project.scenes.length + 1),
    image: null,
    hotspots: [],
    yaw: 0,
    pitch: 0,
  };
  project.scenes.push(s);
  current = s.id;
  hotspotId = null;
  changed();
  renderEditor();
  if (narrow()) ed.pano.scrollIntoView({ block: "start" });
}
function renderList() {
  keepFocus(fillList);
}
function newRoom() {
  const room = addRoom(project, crypto.randomUUID());
  if (!room) return notice(`Ein Rundgang kann höchstens ${MAX_ROOMS} Räume haben.`);
  changed();
  renderList();
  roomsDialog(room.id);
}
function fillList() {
  const host = ed.list,
    head = el("div", null, "section-head");
  head.append(el("h2", "Aufnahmen"), el("span", String(project.scenes.length), "tag tag-neutral"));
  host.replaceChildren(head, uploadZone());
  if (project.scenes.length) host.append(recordingTips(), ed.uploads);
  else {
    host.append(el("p", "Noch keine Aufnahmen. Jedes hochgeladene Panorama wird ein Aufnahmestandort.", "muted"));
    return;
  }
  for (const group of listGroups()) {
    if (group.title) {
      const groupHead = el("div", null, "scene-group"),
        name = el("h3", group.title);
      if (group.area) name.append(" ", el("span", group.area, "scene-group-area"));
      groupHead.append(name, el("span", group.count));
      host.append(groupHead);
    }
    if (group.hint) host.append(el("p", group.hint, "scene-group-hint"));
    if (!group.scenes.length) continue;
    const list = el("ul", null, "scene-list");
    list.setAttribute("aria-label", group.title || "Standorte");
    list.append(...group.scenes.map(sceneRow));
    host.append(list);
  }
  const add = labeledButton("Standort ohne Bild anlegen", "plus", addEmptyScene, "btn btn-ghost btn-small");
  add.disabled = importing;
  const foot = el("div", null, "scene-list-foot");
  foot.append(
    labeledButton("Räume verwalten", "pencil", () => roomsDialog(), "btn btn-ghost btn-small"),
    labeledButton("Raum anlegen", "plus", newRoom, "btn btn-ghost btn-small"),
    add,
  );
  host.append(foot);
}
/** Gruppen der Liste: nach Räumen; solange es keine gibt, nach Grundriss wie bisher. */
function listGroups() {
  const scenes = project.scenes;
  if (project.rooms.length) {
    const known = new Set(project.rooms.map((r) => r.id)),
      loose = scenes.filter((s) => !known.has(s.roomId)),
      groups = [];
    if (loose.length)
      groups.push({
        title: "Ohne Raum",
        count: countText(loose.length, "Aufnahme", "Aufnahmen"),
        hint: "Ordne diese Aufnahmen einem Raum zu (Inspektor › Raum). Besucher sehen sie sonst unter „Weitere Ansichten“.",
        scenes: loose,
      });
    for (const r of project.rooms) {
      const inside = scenes.filter((s) => s.roomId === r.id);
      groups.push({ title: r.name, area: r.area, count: inside.length ? countText(inside.length, "Standort", "Standorte") : "Keine Aufnahme", scenes: inside });
    }
    return groups;
  }
  if (!project.floors.some((f) => f.image)) return [{ scenes }];
  const open = scenes.filter((s) => !s.plan);
  return [
    { scenes: scenes.filter((s) => s.plan) },
    ...(open.length ? [{ title: "Nicht im Grundriss", count: countText(open.length, "Aufnahme", "Aufnahmen"), scenes: open }] : []),
  ].filter((g) => g.scenes.length);
}
function selectScene(id) {
  if (id !== current) {
    current = id;
    hotspotId = null;
    placing = false;
    calibrating = null;
    lastView = null;
    const s = currentScene();
    const suggestion = kiReview?.entryFor(id);
    const wanted = suggestion && !suggestion.decision && canPlace(project, suggestion.item) && suggestion.item.floorId;
    const target = wanted || (s?.plan ? floorIdOf(project, s) : null);
    const moved = !!target && target !== currentFloor()?.id;
    if (moved) floorId = target;
    renderList();
    renderPano();
    renderInspector();
    if (moved) renderPlan();
    else {
      ed.drawPins?.();
      refreshPlanInfo();
    }
  }
  if (narrow()) ed.pano.scrollIntoView({ block: "start" });
}

/* ── Panorama ─────────────────────────────────────────────────────────────── */
function setTool(next) {
  if (next === "nav" && project.scenes.length < 2) {
    notice("Für einen Übergang brauchst du mindestens zwei Standorte.");
    return;
  }
  placing = placing === next ? false : next;
  calibrating = null;
  refreshPlanInfo();
  renderTools();
  // Tastatur: Im Panorama umsehen, Enter setzt; beim Abbrechen zurück aufs Werkzeug.
  if (placing) ed.viewerHost.querySelector("canvas")?.focus({ preventScroll: true });
  else ed.tools?.[next]?.focus({ preventScroll: true });
}
function renderTools() {
  if (!ed.tools) return;
  for (const [key, b] of Object.entries(ed.tools)) b.setAttribute("aria-pressed", String(key === "calib" ? !!calibrating : placing === key));
  ed.viewerHost.classList.toggle("is-placing", !!placing);
  ed.crosshair.hidden = calibrating?.step !== 1;
  ed.banner.replaceChildren();
  ed.banner.hidden = !placing && !calibrating;
  ed.banner.classList.toggle("ed-banner--wide", calibrating?.step === 1);
  if (calibrating) {
    const cancel = button("Abbrechen", cancelCalibration);
    cancel.type = "button";
    if (calibrating.step === 1) {
      const text = el("span"),
        use = button("Diese Stelle verwenden", useCalibrationView, "ed-banner-primary");
      use.type = "button";
      text.append(el("strong", "Schritt 1 von 2 · Ausrichtung kalibrieren"), el("small", "Drehe das Panorama, bis eine markante Stelle – etwa eine Fensterkante oder ein Türrahmen – genau unter dem Fadenkreuz liegt."));
      ed.banner.append(text, cancel, use);
    } else ed.banner.append(icon("map", 16), el("span", "Schritt 2 von 2: Klicke jetzt im Grundriss auf dieselbe Stelle."), cancel);
    return;
  }
  if (!placing) return;
  const cancel = button("Abbrechen · Esc", () => setTool(placing));
  cancel.type = "button";
  const text = el("span", placing === "nav" ? "Klicke auf die Stelle, an der es weitergeht – etwa eine Tür." : "Klicke auf die Stelle für den Info-Punkt.");
  text.append(el("small", "Mit der Tastatur: Pfeiltasten drehen, Enter setzt in die Bildmitte."));
  ed.banner.append(icon("crosshair", 16), text, cancel);
}
function placeHotspot(coords) {
  if (!placing) return;
  const s = currentScene(),
    target = placing === "nav" ? nearestTarget(project, s.id) : null;
  const h = {
    id: crypto.randomUUID(),
    type: placing,
    label: target ? target.name.slice(0, 120) : "Information",
    yaw: round1(coords.yaw),
    pitch: round1(coords.pitch),
  };
  if (target) h.target = target.id;
  else h.text = "";
  s.hotspots.push(h);
  placing = false;
  hotspotId = h.id;
  viewer.setHotspots(s.hotspots);
  viewer.select(h.id);
  changed();
  renderTools();
  renderList();
  renderInspector();
  if (coords.keyboard) document.querySelector("#hotspot-done")?.focus();
}
function hotspotMoved(h, phase) {
  if (hotspotId !== h.id) pickHotspot(h.id, { look: false });
  if (phase === "end") {
    h.yaw = round1(h.yaw);
    h.pitch = round1(h.pitch);
    changed();
  }
  const yaw = document.querySelector("#f-yaw"),
    pitch = document.querySelector("#f-pitch");
  if (yaw) yaw.value = round1(h.yaw);
  if (pitch) pitch.value = round1(h.pitch);
}
function pickHotspot(id, { look = true, focus = false } = {}) {
  hotspotId = id;
  placing = false;
  renderTools();
  viewer?.select(id);
  const h = selectedHotspot();
  if (h && look) viewer?.lookAt(h.yaw, h.pitch);
  renderInspector();
  if (focus) document.querySelector("#hotspot-done")?.focus();
}
function closeHotspot() {
  const id = hotspotId;
  pickHotspot(null, { look: false });
  document.getElementById("hs-" + id)?.focus();
}
function setStartView() {
  const s = currentScene(),
    view = viewer?.view();
  if (!view) return;
  const before = { yaw: s.yaw, pitch: s.pitch };
  const apply = (next) => {
    Object.assign(s, next);
    changed();
    if (currentScene() === s) renderInspector();
  };
  apply({ yaw: round1(view.yaw), pitch: round1(view.pitch) });
  undoable("Startblick gespeichert: " + s.name, () => apply(before), s);
}
/* Kalibrierung: Der Blick im Panorama und ein Punkt im Grundriss ergeben den Versatz. */
function startCalibration() {
  const s = currentScene();
  if (calibrating) return cancelCalibration();
  if (!s?.plan) {
    notice("Platziere den Standort zuerst im Grundriss, dann lässt sich die Ausrichtung kalibrieren.");
    return;
  }
  placing = false;
  calibrating = { step: 1 };
  if (!onFloor(s)) {
    floorId = floorIdOf(project, s);
    renderPlan();
  }
  renderTools();
  ed.viewerHost?.querySelector("canvas")?.focus({ preventScroll: true });
}
function useCalibrationView() {
  calibrating = { step: 2, yaw: viewer?.view().yaw ?? 0 };
  renderTools();
  ed.drawPins?.();
  refreshPlanInfo();
  if (narrow()) ed.plan.scrollIntoView({ block: "start" });
}
function cancelCalibration() {
  calibrating = null;
  renderTools();
  ed.drawPins?.();
  refreshPlanInfo();
  ed.tools?.calib?.focus({ preventScroll: true });
}
function setCalibration(s, offset, text) {
  const before = s.calib;
  const apply = (value) => {
    if (value) s.calib = value;
    else delete s.calib;
    changed();
    if (currentScene() === s) renderInspector();
    drawCone();
    renderPlanHead();
  };
  apply(offset === null ? undefined : { offset });
  undoable(text, () => apply(before), s);
}
function finishCalibration(point, img) {
  const s = currentScene(),
    offset = calibrationOffset(s.plan, point, img.naturalWidth / img.naturalHeight || 1, calibrating.yaw);
  calibrating = null;
  renderTools();
  setCalibration(s, Math.round(offset * 10) / 10, "Ausrichtung gespeichert. Die Blickrichtung wird jetzt im Grundriss angezeigt.");
  refreshPlanInfo();
}
function drawCone() {
  const s = currentScene();
  ed.cone?.update(onFloor(s) ? viewCone(project, s, lastView) : null);
}
function renderBadge() {
  const s = currentScene();
  if (!s || !ed.badge) return;
  const room = project.rooms.find((r) => r.id === s.roomId);
  ed.badge.replaceChildren(el("strong", sceneNumber(s)), el("span", s.name));
  if (room) ed.badge.append(el("span", room.name, "ed-badge-room"));
}
function renderPano() {
  viewer?.dispose();
  viewer = null;
  ed.tools = null;
  ed.badge = null;
  const host = ed.pano,
    s = currentScene();
  host.replaceChildren();
  if (!project.scenes.length) {
    host.append(uploadHero(), recordingTips(true), ed.uploads);
    return;
  }
  if (!s?.image) {
    const zone = el("label", null, "upload-hero upload-hero--scene"),
      cta = el("span", null, "btn btn-primary btn-lg");
    cta.append(icon("upload", 16), "360°-Bild auswählen");
    zone.append(
      el("strong", "Panorama für diesen Standort", "upload-hero-title"),
      el("span", "Klicken oder ein Bild hierher ziehen. Danach kannst du Hotspots setzen.", "upload-hero-text"),
      cta,
      fileInput((files) => replacePanorama(s, files), { label: "360°-Bild für diesen Standort auswählen" }),
    );
    dropTarget(zone, (files) => replacePanorama(s, files));
    host.append(zone);
    return;
  }
  const stage = el("div", null, "ed-stage"),
    viewerHost = el("div"),
    badge = el("div", null, "ed-badge"),
    zoom = el("div", null, "ed-zoom"),
    banner = el("div", null, "ed-banner"),
    toolbar = el("div", null, "ed-tools"),
    crosshair = el("div", null, "ed-crosshair");
  crosshair.append(icon("crosshair", 64));
  viewerHost.id = "viewer";
  banner.setAttribute("role", "status");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Werkzeuge");
  zoom.append(
    iconButton("Verkleinern", "minus", () => viewer?.zoom(10), "btn btn-icon"),
    iconButton("Vergrößern", "plus", () => viewer?.zoom(-10), "btn btn-icon"),
  );
  const tool = (key, label, iconName) => {
    const b = labeledButton(label, iconName, () => setTool(key), "btn");
    toolbar.append(b);
    return b;
  };
  ed.tools = { nav: tool("nav", "Übergang setzen", "arrow-up"), info: tool("info", "Info-Punkt", "info") };
  toolbar.append(labeledButton("Als Startblick", "crosshair", setStartView, "btn"));
  ed.tools.calib = labeledButton("Ausrichtung kalibrieren", "compass", startCalibration, "btn");
  toolbar.append(ed.tools.calib);
  stage.append(viewerHost, crosshair, badge, zoom, banner, toolbar);
  host.append(stage);
  Object.assign(ed, { badge, banner, viewerHost, crosshair });
  renderBadge();
  renderTools();
  viewer = panorama(viewerHost, s, placeHotspot, (h) => placing || pickHotspot(h.id), {
    editable: true,
    selected: hotspotId,
    onHotspotMove: hotspotMoved,
    onView: (view) => {
      const out = document.querySelector("#view-now");
      if (out) out.textContent = `Aktuell: ${Math.round(view.yaw)}° horizontal · ${Math.round(view.pitch)}° vertikal`;
      lastView = view;
      drawCone();
    },
  });
}

/* ── Inspektor ────────────────────────────────────────────────────────────── */
function fillOrigin(host, s) {
  const state = !s.plan
    ? { icon: "circle-dashed", text: "Noch nicht positioniert" }
    : s.planSource === "ai"
      ? { icon: "sparkles", text: "KI-Schätzung · noch nicht bestätigt" }
      : { icon: "user-check", text: "Von dir gesetzt" };
  const line = el("div", null, "origin-state");
  line.append(icon(state.icon, 15), state.text);
  host.replaceChildren(el("div", "Position im Grundriss", "meta-label"), line);
  if (s.plan && s.planSource === "ai" && s.aiAssignment) {
    const ai = s.aiAssignment;
    host.append(el("p", `${ai.model ? ai.model + " · " : ""}Selbsteinschätzung ${Math.round(ai.confidence * 100)} %${ai.reason ? " – " + ai.reason : ""}`, "muted"));
  }
  if (s.plan && s.planSource === "ai")
    host.append(labeledButton("Position bestätigen", "user-check", () => confirmPosition(s), "btn btn-secondary"));
}
/** Raumauswahl im Inspektor, mit „＋ Neuen Raum anlegen …“ wie im Prototyp. */
function roomField(card, s) {
  const box = el("div", null, "field"),
    l = el("label", "Raum"),
    select = el("select");
  select.id = "f-room";
  l.htmlFor = select.id;
  const option = (value, text) => {
    const o = el("option", text);
    o.value = value;
    select.append(o);
  };
  option("", "– Ohne Raum –");
  for (const r of project.rooms) option(r.id, r.name);
  option("__new", "＋ Neuen Raum anlegen …");
  select.value = s.roomId || "";
  const assign = (id) => {
    if (id) s.roomId = id;
    else delete s.roomId;
    changed();
    renderList();
    renderBadge();
  };
  select.onchange = () => {
    if (select.value !== "__new") return assign(select.value);
    const room = addRoom(project, crypto.randomUUID());
    if (!room) {
      select.value = s.roomId || "";
      notice(`Ein Rundgang kann höchstens ${MAX_ROOMS} Räume haben.`);
      return;
    }
    assign(room.id);
    renderInspector();
    roomsDialog(room.id);
  };
  box.append(l, select, labeledButton("Räume verwalten", "pencil", () => roomsDialog(), "btn btn-ghost btn-small btn-start"), el("p", "Mehrere Standorte können zum selben Raum gehören. Besucher sehen sie als Ansichten eines Raums.", "muted"));
  card.append(box);
}
function calibrationRow(card, s) {
  const row = el("div", null, "insp-row"),
    text = el("div"),
    own = !!s.calib,
    calibrated = offsetOf(project, s) !== null;
  text.append(
    el("div", "Ausrichtung zum Grundriss", "meta-label"),
    el("div", own ? "Kalibriert – die Blickrichtung wird im Grundriss angezeigt." : calibrated ? "Vom Geschoss übernommen – die Blickrichtung wird im Grundriss angezeigt." : "Nicht kalibriert – im Grundriss erscheint keine Blickrichtung."),
  );
  row.append(text);
  if (s.image) row.append(labeledButton(own ? "Neu kalibrieren" : "Kalibrieren", "compass", startCalibration, "btn btn-secondary"));
  card.append(row);
  // Tastaturweg zur Kalibrierung und Feinjustierung; leer entfernt sie.
  textField(card, "f-offset", "Versatz zum Grundriss (°)", s.calib?.offset, (value) => {
    const offset = value === "" ? null : Number(value);
    if (offset !== null && !Number.isFinite(offset)) return;
    setCalibration(s, offset === null ? null : normalizeYaw(offset), offset === null ? "Ausrichtung entfernt: " + s.name : "Ausrichtung geändert: " + s.name);
  }, { type: "number", min: -180, max: 180, step: 1 });
}
function sceneCard(s) {
  const card = el("div", null, "card insp-card"),
    head = el("div", null, "insp-head");
  head.append(
    el("span", "Aufnahmestandort " + sceneNumber(s), "kicker"),
    labeledButton("Entfernen", "trash", () => removeSceneDialog(s), "btn btn-ghost btn-quiet btn-small"),
  );
  card.append(head);
  textField(card, "f-name", "Name des Standorts", s.name, (value) => {
    s.name = value;
    changed();
    renderBadge();
    renderList();
    refreshPlanInfo();
  }, { required: true, maxLength: 150 });
  roomField(card, s);
  const view = el("div", null, "insp-row"),
    viewText = el("div");
  const now = el("div", null, "muted");
  now.id = "view-now";
  viewText.append(
    el("div", "Startblick", "meta-label"),
    el("div", `${Math.round(s.yaw || 0)}° horizontal · ${Math.round(s.pitch || 0)}° vertikal`),
    now,
  );
  view.append(viewText);
  if (s.image) view.append(labeledButton("Aktuelle Ansicht übernehmen", "crosshair", setStartView, "btn btn-secondary"));
  card.append(view);
  if (s.image) {
    const replace = el("div", null, "insp-row");
    replace.append(el("div", "Panorama", "meta-label"), fileButton("Panorama ersetzen", "refresh", (files) => replacePanorama(s, files)));
    card.append(replace);
  }
  calibrationRow(card, s);
  const origin = el("div", null, "origin");
  ed.origin = origin;
  fillOrigin(origin, s);
  card.append(origin);
  return card;
}
function hotspotTarget(h) {
  if (h.type === "info") return "Information";
  const target = sceneById(h.target);
  return target ? `→ ${sceneNumber(target)} ${target.name}` : "→ Ziel fehlt";
}
function hotspotList(s) {
  const card = el("div", null, "card insp-card"),
    head = el("div", null, "insp-head insp-head--start");
  head.append(el("span", "Hotspots in diesem Panorama", "kicker"), el("span", String(s.hotspots.length), "tag tag-neutral"));
  card.append(head);
  if (!s.hotspots.length)
    card.append(el("p", s.image ? "Noch keine Hotspots. Wähle im Panorama „Übergang setzen“ und klicke auf eine Tür oder einen Durchgang." : "Hotspots setzt du, sobald der Standort ein Panorama hat.", "muted"));
  else {
    const list = el("ul", null, "hotspot-list");
    list.setAttribute("aria-label", "Hotspots");
    for (const h of s.hotspots) {
      const item = el("li"),
        row = button(null, () => pickHotspot(h.id, { focus: true }), "hotspot-row"),
        mark = el("span", null, "hotspot-mark"),
        text = el("span", null, "hotspot-row-text");
      row.type = "button";
      row.id = "hs-" + h.id;
      mark.dataset.type = h.type;
      mark.append(icon(h.type === "info" ? "info" : "arrow-up", 14));
      text.append(el("span", h.label, "hotspot-row-label"), el("span", hotspotTarget(h), "hotspot-row-target"));
      row.append(mark, text, icon("chevron-right", 14));
      item.append(row);
      list.append(item);
    }
    card.append(list);
  }
  const inbound = project.scenes.filter((o) => o.id !== s.id && o.hotspots.some((h) => h.type === "nav" && h.target === s.id));
  card.append(el("p", inbound.length ? "Erreichbar von: " + inbound.map((o) => `${sceneNumber(o)} ${o.name}`).join(", ") : "Noch kein Übergang führt hierher.", "muted"));
  return card;
}
function redrawHotspots() {
  const s = currentScene();
  if (s) viewer?.setHotspots(s.hotspots);
  renderList();
  renderInspector();
}
const LINK_FIELDS = ["type", "label", "text", "target", "reverseId", "reverseAuto"];
/**
 * Änderung, die einen automatischen Rückweg kosten kann. edit liefert die gelöschten
 * Hotspots; dann gibt es ein Rückgängig, das auch einen neu angelegten Rückweg wieder wegnimmt.
 */
function editLinkedHotspot(s, h, edit, removedText, keptText) {
  const before = Object.fromEntries(LINK_FIELDS.map((key) => [key, h[key]])),
    removed = edit();
  changed();
  redrawHotspots();
  if (!removed.length) {
    if (keptText) notice(keptText);
    return;
  }
  undoable(removedText, () => {
    if (!s.hotspots.includes(h)) return;
    removeReverse(project, s.id, h.id);
    for (const key of LINK_FIELDS) {
      if (before[key] === undefined) delete h[key];
      else h[key] = before[key];
    }
    restoreHotspots(project, removed);
    changed();
    redrawHotspots();
  }, s);
}
function setHotspotType(s, h, type) {
  if (h.type === type) return;
  if (type === "nav") {
    const target = nearestTarget(project, s.id);
    if (!target) {
      notice("Für einen Übergang brauchst du mindestens zwei Standorte.");
      renderInspector();
      return;
    }
    h.type = "nav";
    h.target = target.id;
    delete h.text;
    if (h.label === "Information") h.label = target.name.slice(0, 120);
    changed();
    redrawHotspots();
    return;
  }
  const targetName = sceneById(h.target)?.name;
  editLinkedHotspot(s, h, () => {
    const removed = removeReverse(project, s.id, h.id);
    if (h.label === targetName?.slice(0, 120)) h.label = "Information";
    h.type = "info";
    h.text = "";
    delete h.target;
    return removed;
  }, `Rückweg in „${targetName}“ entfernt.`);
}
function setHotspotTarget(s, h, targetId) {
  const target = sceneById(targetId);
  editLinkedHotspot(s, h, () => {
    const removed = removeReverse(project, s.id, h.id);
    if (h.label === sceneById(h.target)?.name.slice(0, 120)) h.label = target.name.slice(0, 120);
    h.target = targetId;
    // Nur ein automatischer Rückweg zieht mit; ein entkoppelter Übergang bleibt, wo er ist.
    if (removed.length) addReverse(project, s.id, h.id, crypto.randomUUID());
    return removed;
  }, `Rückweg nach „${target.name}“ verlegt, dort in Startblickrichtung.`);
}
function toggleReverse(s, h, on) {
  const target = sceneById(h.target);
  if (on) {
    const back = addReverse(project, s.id, h.id, crypto.randomUUID());
    changed();
    redrawHotspots();
    notice(back?.reverseAuto
      ? `Rückweg in „${target.name}“ angelegt – dort in Startblickrichtung. Position bei Bedarf anpassen.`
      : `Mit dem vorhandenen Übergang in „${target.name}“ verknüpft.`);
    return;
  }
  editLinkedHotspot(s, h, () => removeReverse(project, s.id, h.id),
    `Rückweg in „${target.name}“ entfernt.`,
    `Verknüpfung mit „${target.name}“ gelöst. Beide Übergänge bleiben bestehen.`);
}
function removeHotspot(s, h) {
  const removed = deleteHotspot(project, s.id, h.id);
  hotspotId = null;
  changed();
  redrawHotspots();
  undoable(removed.length === 2 ? `Hotspot „${h.label}“ und sein Rückweg entfernt.` : `Hotspot „${h.label}“ entfernt.`, () => {
    restoreHotspots(project, removed);
    changed();
    redrawHotspots();
  });
}
function hotspotEditor(s, h) {
  const card = el("div", null, "card insp-card"),
    head = el("div", null, "insp-head"),
    done = labeledButton("Fertig", "check", closeHotspot, "btn btn-secondary");
  done.id = "hotspot-done";
  head.append(el("span", "Hotspot bearbeiten", "kicker"), done);
  const seg = el("div", null, "seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", "Art des Hotspots");
  for (const [type, label, iconName] of [["nav", "Übergang", "arrow-up"], ["info", "Information", "info"]]) {
    const option = el("label", null, "seg-option"),
      radio = el("input", null, "visually-hidden");
    radio.type = "radio";
    radio.name = "hotspot-type";
    radio.id = "f-type-" + type;
    radio.checked = h.type === type;
    radio.onchange = () => setHotspotType(s, h, type);
    option.append(radio, icon(iconName, 14), label);
    seg.append(option);
  }
  card.append(head, seg);
  const refreshLabel = () => {
    viewer?.setHotspots(s.hotspots);
    changed();
  };
  if (h.type === "nav") {
    const box = el("div", null, "field"),
      l = el("label", "Ziel"),
      select = el("select");
    select.id = "f-target";
    l.htmlFor = select.id;
    for (const group of sceneGroups({ ...project, scenes: project.scenes.filter((x) => x.id !== s.id) })) {
      const host = group.name ? el("optgroup") : select;
      if (group.name) {
        host.label = group.name;
        select.append(host);
      }
      for (const o of group.scenes) {
        const option = el("option", sceneNumber(o) + " · " + o.name);
        option.value = o.id;
        host.append(option);
      }
    }
    select.value = h.target;
    select.onchange = () => setHotspotTarget(s, h, select.value);
    box.append(l, select);
    card.append(box);
  }
  textField(card, "f-label", "Beschriftung für Besucher", h.label, (value) => {
    h.label = value;
    refreshLabel();
  }, { required: true, maxLength: 120 });
  if (h.type === "info")
    textField(card, "f-text", "Informationstext", h.text, (value) => {
      h.text = value;
      changed();
    }, { rows: 4, maxLength: 5000 });
  if (h.type === "nav") {
    const target = sceneById(h.target),
      l = el("label", null, "switch"),
      input = el("input"),
      text = el("span");
    input.type = "checkbox";
    input.id = "f-reverse";
    input.setAttribute("role", "switch");
    input.checked = !!h.reverseId;
    input.onchange = () => toggleReverse(s, h, input.checked);
    text.append(`Rückweg in „${target?.name}“ anlegen`, el("small", "Wird in der Startblickrichtung des Ziels angelegt; dort anschließend verschieben."));
    l.append(input, el("span", null, "switch-track"), text);
    card.append(l);
  }
  const position = el("div", null, "insp-pair");
  const number = (id, label, key, limit) =>
    textField(position, id, label, h[key], (value) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return;
      h[key] = key === "yaw" ? normalizeYaw(n) : Math.max(-limit, Math.min(limit, n));
      viewer?.lookAt(h.yaw, h.pitch);
      changed();
    }, { type: "number", min: -limit, max: limit, step: 0.5, required: true });
  number("f-yaw", "Horizontal (°)", "yaw", 180);
  number("f-pitch", "Vertikal (°)", "pitch", 90);
  card.append(position, el("p", "Oder den Punkt direkt im Panorama ziehen.", "muted"));
  const actions = el("div", null, "insp-actions");
  if (h.type === "nav")
    actions.append(labeledButton(`Zu „${sceneById(h.target)?.name}“ wechseln`, "chevron-right", () => selectScene(h.target), "btn btn-secondary"));
  actions.append(labeledButton("Hotspot entfernen", "trash", () => removeHotspot(s, h), "btn btn-ghost btn-danger-text"));
  card.append(actions);
  return card;
}
function renderInspector() {
  const s = currentScene();
  keepFocus(() => {
    ed.insp.replaceChildren();
    ed.insp.hidden = !s;
    ed.origin = null;
    if (!s) return;
    const h = selectedHotspot();
    if (!h) hotspotId = null;
    const entry = kiReview?.entryFor(s.id);
    if (entry) ed.insp.append(reviewCard(kiReview, entry, decideInPlan, (e) => undoInPlan(kiReview, e)));
    ed.insp.append(sceneCard(s), h ? hotspotEditor(s, h) : hotspotList(s));
  });
}
function removeSceneDialog(s) {
  const inbound = project.scenes.filter((o) => o.hotspots.some((h) => h.type === "nav" && h.target === s.id)).length;
  const { dialog, actions, show } = openDialog("Standort entfernen?");
  dialog.append(el("p", `„${s.name}“ wird mit Panorama und Hotspots aus dem Entwurf entfernt.` + (inbound ? ` ${countText(inbound, "Übergang", "Übergänge")} dorthin ${inbound === 1 ? "wird" : "werden"} ebenfalls gelöscht.` : "")));
  const cancel = button("Abbrechen", () => dialog.close(), "btn btn-secondary");
  cancel.type = "button";
  const remove = labeledButton("Standort entfernen", "trash", () => {
    const index = project.scenes.indexOf(s);
    removeScene(project, s.id);
    current = (project.scenes[index] || project.scenes[index - 1])?.id;
    hotspotId = null;
    placing = false;
    dialog.close();
    changed();
    renderEditor();
    notice(`Standort „${s.name}“ entfernt.`);
  }, "btn btn-danger");
  actions.append(cancel, remove);
  show(cancel);
}

/* ── Grundriss ────────────────────────────────────────────────────────────── */
function planChanged(s) {
  changed();
  renderList();
  refreshPlanInfo();
  const bar = floorBar();
  ed.floorBar?.replaceWith(bar);
  ed.floorBar = bar;
}
/** Setzt die Position im gezeigten Geschoss; schnelle Folgeschritte teilen sich ein „Rückgängig“. */
function movePlan(s, next, text, floor = currentFloor()?.id) {
  if (!planUndo || planUndo.id !== s.id || Date.now() - planUndo.at > 6000)
    planUndo = { id: s.id, before: placementOf(s) };
  planUndo.at = Date.now();
  const { before } = planUndo;
  s.plan = next;
  s.planSource = "manual";
  if (floor) moveToFloor(project, s, floor);
  planChanged(s);
  undoable(text || "Position geändert: " + s.name, () => {
    planUndo = null;
    restorePlacement(project, s, before);
    planChanged(s);
    renderPlan();
  }, s);
}
function confirmPosition(s) {
  movePlan(s, s.plan, "Position bestätigt: " + s.name, floorIdOf(project, s));
  ed.drawPins?.();
}
const planClamp = (value) => Math.max(0, Math.min(1, value));
function plan(host, floor) {
  const p = el("div", null, "plan"),
    img = el("img"),
    cone = planCone(52);
  img.src = floor.image;
  img.alt = "Grundriss " + floor.name;
  p.append(img, cone.node);
  ed.cone = cone;
  const place = (b, s) => {
    b.style.left = s.plan.x * 100 + "%";
    b.style.top = s.plan.y * 100 + "%";
  };
  const pin = (s) => {
    let didDrag = false;
    const b = button(
      sceneNumber(s),
      () => {
        if (!didDrag) selectScene(s.id);
      },
      "pin",
    );
    b.type = "button";
    b.title = s.name;
    b.setAttribute("aria-label", "Im Grundriss: " + s.name);
    if (s.id === current) b.setAttribute("aria-current", "true");
    place(b, s);
    if (preview) return b;
    b.id = "pin-" + s.id;
    b.classList.toggle("pin--ai", s.planSource === "ai");
    let origin;
    b.onpointerdown = (e) => {
      origin = { x: e.clientX, y: e.clientY, plan: { ...s.plan } };
      didDrag = false;
      b.setPointerCapture(e.pointerId);
    };
    b.onpointermove = (e) => {
      if (!origin) return;
      if (!didDrag && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 4) return;
      didDrag = true;
      const r = img.getBoundingClientRect();
      s.plan = {
        x: planClamp((e.clientX - r.left) / r.width),
        y: planClamp((e.clientY - r.top) / r.height),
      };
      place(b, s);
    };
    b.onpointerup = () => {
      const from = origin;
      origin = null;
      if (!didDrag) return;
      const next = s.plan;
      s.plan = from.plan;
      movePlan(s, next);
      if (s.id === current) draw();
      else selectScene(s.id);
    };
    b.onpointercancel = () => {
      if (origin) {
        s.plan = origin.plan;
        place(b, s);
      }
      origin = null;
    };
    b.onkeydown = (e) => {
      const step = e.shiftKey ? 0.02 : 0.005;
      const delta = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[e.key];
      if (!delta) return;
      e.preventDefault();
      movePlan(s, { x: planClamp(s.plan.x + delta[0]), y: planClamp(s.plan.y + delta[1]) });
      b.classList.remove("pin--ai");
      place(b, s);
    };
    return b;
  };
  const suggestionPin = (e) => {
    const s = kiReview.sceneOf(e);
    const b = button(e.number, () => selectScene(s.id), "pin pin--ai pin--suggestion");
    b.type = "button";
    b.id = "pin-ki-" + s.id;
    b.setAttribute("aria-label", "KI-Vorschlag: " + s.name);
    if (s.id === current) b.setAttribute("aria-current", "true");
    place(b, { plan: e.item });
    return b;
  };
  const draw = () => {
    keepFocus(() => {
      for (const old of p.querySelectorAll(".pin")) old.remove();
      for (const s of project.scenes) if (onFloor(s, floor)) p.append(pin(s));
      if (!preview) for (const e of kiReview?.open() || []) if (e.item.x !== null && e.item.floorId === floor.id) p.append(suggestionPin(e));
      p.classList.toggle("is-placing", !preview && !!currentScene() && (calibrating?.step === 2 || !onFloor(currentScene(), floor)));
      p.classList.toggle("is-calibrating", calibrating?.step === 2);
    });
    drawCone();
  };
  draw();
  if (!preview) {
    ed.drawPins = draw;
    p.onclick = (e) => {
      if (e.target !== img) return;
      const s = currentScene();
      if (!s) return;
      const r = img.getBoundingClientRect(),
        point = { x: planClamp((e.clientX - r.left) / r.width), y: planClamp((e.clientY - r.top) / r.height) };
      if (calibrating?.step === 2) finishCalibration(point, img);
      else movePlan(s, point);
      draw();
    };
  }
  host.append(p);
}
function refreshPlanInfo() {
  const s = currentScene();
  if (ed.origin && s) fillOrigin(ed.origin, s);
  if (!ed.planNote) return;
  const note = ed.planNote;
  let text = "Wähle eine Aufnahme aus.",
    iconName = "info";
  note.dataset.tone = "info";
  if (calibrating?.step === 2) {
    text = "Schritt 2 von 2: Klicke im Grundriss auf die Stelle, die im Panorama unter dem Fadenkreuz lag.";
    iconName = "crosshair";
    note.dataset.tone = "warn";
  } else if (s?.plan && !onFloor(s)) {
    const other = project.floors.find((f) => f.id === floorIdOf(project, s));
    text = `„${s.name}“ ist im Geschoss ${other?.name || "?"} platziert. Ein Klick hier verschiebt die Aufnahme in dieses Geschoss.`;
    iconName = "crosshair";
    note.dataset.tone = "warn";
  } else if (s && !s.plan) {
    text = `„${s.name}“ ist noch nicht im Grundriss. Klicke auf die Stelle, an der die Aufnahme entstanden ist, oder setze den Punkt in die Mitte und verschiebe ihn mit den Pfeiltasten.`;
    iconName = "crosshair";
    note.dataset.tone = "warn";
  } else if (s?.planSource === "ai") {
    text = `Position ${sceneNumber(s)} ist eine KI-Schätzung. Prüfe sie im Panorama, verschiebe den Punkt oder bestätige ihn.`;
    iconName = "sparkles";
    note.dataset.tone = "ai";
  } else if (s) {
    text = `Punkt ${sceneNumber(s)} ziehen oder auf den Grundriss klicken. Feinjustierung: Punkt fokussieren, Pfeiltasten (Umschalt = größere Schritte).`;
  }
  note.replaceChildren(icon(iconName, 15), el("span", text));
  ed.planConfirm.replaceChildren();
  if (s && !s.plan)
    ed.planConfirm.append(labeledButton("In die Mitte setzen", "crosshair", () => {
      movePlan(s, { x: 0.5, y: 0.5 });
      ed.drawPins?.();
      document.getElementById("pin-" + s.id)?.focus();
    }, "btn btn-secondary"));
  if (s?.plan && s.planSource === "ai" && onFloor(s))
    ed.planConfirm.append(labeledButton("Position bestätigen", "user-check", () => confirmPosition(s), "btn btn-secondary"));
}
/** Das gezeigte Geschoss; ohne Geschoss entsteht beim ersten Grundriss das Erdgeschoss. */
function ensureFloor() {
  if (!project.floors.length) floorId = addFloor(project, crypto.randomUUID()).id;
  return currentFloor();
}
async function replaceFloorplan(files) {
  const owner = project,
    next = await image(files[0]);
  if (project !== owner) return;
  const floor = ensureFloor(),
    before = floor.image;
  const apply = (value) => {
    floor.image = value;
    changed();
    renderList();
    renderPlan();
    renderInspector();
  };
  apply(next);
  const stale = kiReview?.open().some((e) => e.item.floorId === floor.id);
  if (before) undoable("Grundriss übernommen" + (stale ? " · Offene KI-Vorschläge beziehen sich auf den alten Grundriss" : ""), () => apply(before));
  else notice("Grundriss übernommen");
}
async function openAi() {
  if (!(await confirmDiscardReview())) return;
  if (kiReview) {
    kiReview = null;
    renderReviewBar();
    renderInspector();
    renderPlan();
  }
  return aiAssignmentDialog(
    project,
    save,
    () => {
      changed();
      renderEditor();
    },
    (text, options) => notice(text, options?.undo ? { undo: boundUndo(() => project, null, options.undo), owned: true } : undefined),
    startPlanReview,
  );
}
/* Grundriss-Prüfmodus: Leiste über dem Editor, Karte im Inspektor, gestrichelte Punkte im Plan. */
function renderReviewBar() {
  ed.kiBar?.remove();
  ed.kiBar = null;
  if (!kiReview) return;
  ed.kiBar = reviewBar(kiReview, { onRejectRest: rejectRest, onEnd: endPlanReview });
  ed.root.querySelector(".editor-grid").before(ed.kiBar);
}
function startPlanReview(review) {
  kiReview = review;
  renderReviewBar();
  renderInspector();
  renderPlan();
  showEntry(review.open()[0]);
  // Auf breiten Fenstern bleibt das Panorama im Bild, die Karte liegt darunter.
  document.querySelector("#ki-card-accept")?.focus({ preventScroll: !narrow() });
}
/** Springt zum Vorschlag; das Geschoss folgt auch, wenn der Standort schon gewählt ist. */
function showEntry(entry) {
  if (!entry) return;
  if (entry.sceneId !== current) return selectScene(entry.sceneId);
  if (canPlace(project, entry.item) && entry.item.floorId !== currentFloor()?.id) {
    floorId = entry.item.floorId;
    renderPlan();
  }
}
function undoInPlan(review, entry) {
  review.undo(entry);
  if (kiReview !== review) return;
  renderReviewBar();
  renderInspector();
  renderPlan();
  showEntry(entry);
  document.querySelector("#ki-card-accept")?.focus();
}
function decideInPlan(entry, mode) {
  const review = kiReview;
  const decision = review.decide(entry, mode);
  if (decision !== "rejected") undoable(`Vorschlag ${entry.number} übernommen.`, () => undoInPlan(review, entry));
  renderReviewBar();
  renderInspector();
  renderPlan();
  const open = kiReview.open();
  showEntry(open.find((e) => Number(e.number) > Number(entry.number)) || open[0]);
  (document.querySelector("#ki-card-accept") || document.querySelector("#ki-review-end"))?.focus();
}
function rejectRest() {
  for (const entry of kiReview.open()) kiReview.decide(entry, "reject");
  renderReviewBar();
  renderInspector();
  renderPlan();
  document.querySelector("#ki-review-end")?.focus();
}
function endPlanReview() {
  const review = kiReview;
  const applied = review.applied();
  kiReview = null;
  renderReviewBar();
  renderInspector();
  renderPlan();
  const text = `KI-Prüfung beendet${applied ? " · " + countText(applied, "Vorschlag", "Vorschläge") + " übernommen, Positionen bleiben KI-Schätzungen, bis du sie bestätigst" : ""}.`;
  if (applied) undoable(text, () => review.undoAll());
  else notice(text);
}
/** Offene Vorschläge sind bezahlt: Verlassen des Editors fragt nach. */
function confirmDiscardReview() {
  const open = kiReview?.open().length;
  if (!open) return Promise.resolve(true);
  return new Promise((resolve) => {
    const { dialog, actions, show } = openDialog("Prüfung verlassen?");
    dialog.append(el("p", `${countText(open, "Vorschlag ist", "Vorschläge sind")} noch offen und gehen verloren. Eine neue Auswertung kostet erneut.`));
    const stay = button("Weiter prüfen", () => dialog.close(), "btn btn-secondary");
    stay.type = "button";
    let dropped = false;
    const drop = button("Verwerfen", () => {
      dropped = true;
      dialog.close();
    }, "btn btn-danger");
    drop.type = "button";
    actions.append(stay, drop);
    dialog.addEventListener("close", () => resolve(dropped));
    show(stay);
  });
}
/** Lehnt der Dienst den Stand ab, hilft kein Warten: Verlassen ist nur noch mit Verwerfen möglich. */
function confirmDiscardDraft(error) {
  return new Promise((resolve) => {
    const { dialog, actions, show } = openDialog("Entwurf nicht gespeichert");
    dialog.append(el("p", `Der Dienst hat den Stand abgelehnt: ${error.message} Beim Verlassen gehen die Änderungen seit dem letzten Speichern verloren.`));
    const stay = button("Im Editor bleiben", () => dialog.close(), "btn btn-secondary");
    stay.type = "button";
    let dropped = false;
    const drop = button("Änderungen verwerfen", () => {
      dropped = true;
      dialog.close();
    }, "btn btn-danger");
    drop.type = "button";
    actions.append(stay, drop);
    dialog.addEventListener("close", () => resolve(dropped));
    show(stay);
  });
}
function renderPlanHead() {
  if (!ed.planHint) return;
  const s = currentScene();
  ed.planHint.textContent = !currentFloor()?.image || !s?.plan ? "" : offsetOf(project, s) !== null ? "Blickrichtung kalibriert" : "Blickrichtung erst nach Kalibrierung";
}
function pickFloor(id) {
  floorId = id;
  floorEditing = false;
  calibrating = null;
  renderTools();
  renderPlan();
  document.getElementById("floor-" + id)?.focus();
}
function floorAdd() {
  if (!project.floors.length) addFloor(project, crypto.randomUUID());
  const floor = addFloor(project, crypto.randomUUID());
  if (!floor) {
    notice(`Ein Rundgang kann höchstens ${MAX_FLOORS} Geschosse haben.`);
    return;
  }
  floorId = floor.id;
  floorEditing = true;
  changed();
  renderList();
  renderPlan();
  document.querySelector("#fl-n")?.select();
}
function floorDelete(floor) {
  const record = removeFloor(project, floor.id),
    lost = record.scenes.length;
  floorId = project.floors[0]?.id;
  floorEditing = false;
  calibrating = null;
  changed();
  renderEditor();
  undoable(`„${floor.name}“ gelöscht.` + (lost ? ` ${countText(lost, "Standort ist", "Standorte sind")} wieder „Nicht im Grundriss“.` : ""), () => {
    restoreFloor(project, record);
    floorId = floor.id;
    changed();
    renderEditor();
  });
}
/** Reiter der Geschosse; ohne Geschoss steht der Name des ersten, das mit dem Grundriss entsteht. */
function floorBar() {
  const bar = el("div", null, "floor-bar"),
    tabs = el("div", null, "floor-tabs"),
    shown = currentFloor();
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Geschosse");
  const list = project.floors.length ? project.floors : [{ id: null, name: "Erdgeschoss" }];
  for (const f of list) {
    const count = f.image ? String(project.scenes.filter((s) => onFloor(s, f)).length) : "kein Plan",
      b = button(null, () => f.id && pickFloor(f.id), "floor-tab");
    b.type = "button";
    if (f.id) b.id = "floor-" + f.id;
    b.setAttribute("aria-pressed", String(!f.id || f === shown));
    b.append(f.name, el("span", count, "floor-tab-count"));
    tabs.append(b);
  }
  const edit = iconButton("Geschoss bearbeiten", "pencil", () => {
    floorEditing = !floorEditing;
    renderPlan();
    document.querySelector(floorEditing ? "#fl-n" : "#floor-edit")?.focus();
  }, "btn btn-ghost btn-icon floor-edit");
  edit.id = "floor-edit";
  edit.setAttribute("aria-expanded", String(floorEditing));
  edit.disabled = !shown;
  bar.append(tabs, labeledButton("Geschoss", "plus", floorAdd, "btn btn-ghost btn-small"), edit);
  return bar;
}
function floorEditor(floor) {
  const box = el("div", null, "floor-form"),
    fields = el("div", null, "floor-fields"),
    foot = el("div", null, "floor-foot"),
    s = currentScene();
  textField(fields, "fl-n", "Name des Geschosses", floor.name, (value) => {
    floor.name = value;
    changed();
    renderList();
    renderPlan();
  }, { required: true, maxLength: 100 });
  textField(fields, "fl-s", "Kürzel", floor.short, (value) => {
    floor.short = value;
    changed();
    renderList();
  }, { required: true, maxLength: 6 });
  foot.append(el("span", "Auch für Wohnungen in einem Mehrfamilienhaus: z. B. „Treppenhaus EG“ und „Wohnung 2. OG“.", "muted"));
  if (project.floors.length > 1) {
    const lost = project.scenes.filter((x) => onFloor(x, floor)).length;
    foot.append(labeledButton(lost ? `Geschoss löschen (${countText(lost, "Standort verliert", "Standorte verlieren")} die Position)` : "Geschoss löschen", "trash", () => floorDelete(floor), "btn btn-ghost btn-danger-text btn-small"));
  }
  box.append(fields, foot);
  // floor.calib: Sind alle Aufnahmen gleich ausgerichtet, genügt eine Kalibrierung je Geschoss.
  const shared = el("div", null, "floor-foot");
  const setShared = (value) => {
    if (value) floor.calib = value;
    else delete floor.calib;
    changed();
    renderPlan();
    renderInspector();
  };
  if (floor.calib) {
    shared.append(el("span", `Gilt für alle Standorte ohne eigene Kalibrierung: ${floor.calib.offset}°.`, "muted"), labeledButton("Entfernen", "x", () => setShared(null), "btn btn-ghost btn-small"));
    box.append(shared);
  } else if (s?.calib && onFloor(s, floor)) {
    shared.append(el("span", "Alle Aufnahmen gleich ausgerichtet? Dann gilt diese Kalibrierung für das ganze Geschoss.", "muted"), labeledButton(`Von „${s.name}“ übernehmen`, "compass", () => setShared({ offset: s.calib.offset }), "btn btn-ghost btn-small"));
    box.append(shared);
  }
  return box;
}
function renderPlan() {
  const host = ed.plan,
    head = el("div", null, "section-head"),
    floor = currentFloor();
  ed.planNote = ed.drawPins = ed.cone = null;
  ed.planHint = el("span", null, "plan-hint");
  head.append(el("h2", "Grundriss"), ed.planHint);
  if (floor?.image) head.append(fileButton("Ersetzen", null, replaceFloorplan, "btn btn-ghost btn-small"));
  ed.floorBar = floorBar();
  host.replaceChildren(head, ed.floorBar);
  if (floorEditing && floor) host.append(floorEditor(floor));
  renderPlanHead();
  if (!floor?.image) {
    const zone = el("label", null, "plan-upload");
    zone.append(
      icon("map", 26),
      el("strong", `Grundriss für ${floor?.name || "Erdgeschoss"} hochladen`),
      el("span", "JPEG, PNG oder WebP. Danach jeden Standort im Grundriss anklicken."),
      fileInput(replaceFloorplan, { label: "Grundriss hochladen" }),
    );
    dropTarget(zone, replaceFloorplan);
    host.append(zone);
    return;
  }
  ed.planNote = el("div", null, "plan-note");
  const frame = el("div", null, "plan-frame"),
    legend = el("div", null, "plan-legend"),
    set = el("span"),
    estimate = el("span");
  set.append(el("i", null, "legend-pin"), "Von dir gesetzt");
  estimate.append(el("i", null, "legend-pin legend-pin--ai"), "KI-Schätzung");
  legend.append(set, estimate);
  if (kiReview) {
    const suggested = el("span");
    suggested.append(el("i", null, "legend-pin legend-pin--ai"), "Vorschlag");
    legend.append(suggested);
  }
  ed.planConfirm = el("div");
  plan(frame, floor);
  host.append(
    ed.planNote,
    frame,
    legend,
    ed.planConfirm,
    labeledButton("Mit KI zuordnen …", "sparkles", openAi, "btn btn-secondary"),
  );
  refreshPlanInfo();
}

/* ── Kopf: Speicher- und Veröffentlichungsstatus ──────────────────────────── */
function savedAtText(at) {
  const time = at.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : formatDay(at) + ", " + time;
}
function renderSaveState() {
  if (!ed) return;
  const { status, at, failure } = saveState,
    out = ed.save;
  out.dataset.state = status;
  const parts = {
    saved: ["cloud-check", at ? "Gespeichert · " + savedAtText(at) : "Gespeichert"],
    saving: ["loader", "Wird gespeichert …"],
    error: ["cloud-off", "Nicht gespeichert"],
  }[status];
  out.replaceChildren(icon(parts[0], 14), parts[1]);
  ed.alert.replaceChildren();
  if (!failure) return;
  const text = el("span");
  text.append(el("strong", "Speichern fehlgeschlagen. "), failure);
  const retry = labeledButton("Jetzt erneut versuchen", "restore", () => save().catch(() => {}), "btn btn-danger");
  ed.alert.append(icon("alert", 18), text, retry);
}
function renderPublishState() {
  if (!ed) return;
  const state = publicationState(project),
    host = ed.publication;
  ed.publishLabel.textContent = state.action;
  if (state.kind !== "diverged") closeChanges();
  host.replaceChildren();
  if (state.kind === "draft") host.append(el("span", state.label, "tag tag-neutral"));
  else if (state.kind === "same") {
    const tag = el("span", null, "tag tag-accent");
    tag.append(icon("globe", 12), state.label);
    host.append(tag);
  } else {
    const toggle = button(null, () => (ed.changes.hidden ? openChanges() : closeChanges(true)), "tag tag-outline tag-button");
    toggle.type = "button";
    toggle.id = "publication-toggle";
    toggle.setAttribute("aria-expanded", String(!ed.changes.hidden));
    toggle.setAttribute("aria-controls", "publication-changes");
    toggle.append(icon("globe", 12), state.label, icon("chevron-down", 12));
    host.append(toggle);
  }
  if (!ed.changes.hidden) fillChanges(state);
}
function fillChanges(state) {
  const at = project.published?.publishedAt ? new Date(project.published.publishedAt).toLocaleDateString("de-DE") : "";
  const list = el("ul"),
    actions = el("div", null, "popover-actions"),
    view = el("a", null, "btn btn-secondary");
  list.append(...state.changes.map((text) => el("li", text)));
  view.href = publicUrl();
  view.target = "_blank";
  view.rel = "noopener";
  view.append(icon("external", 15), "Öffentlichen Stand ansehen");
  actions.append(view, labeledButton("Änderungen veröffentlichen", null, publishDialog, "btn btn-primary"));
  ed.changes.replaceChildren(
    el("p", "Unterschiede zum veröffentlichten Stand" + (at ? " vom " + at : ""), "kicker"),
    list,
    el("p", "Besucher sehen diese Änderungen erst nach dem Veröffentlichen.", "muted"),
    actions,
  );
}
function openChanges() {
  closeMenu();
  ed.changes.hidden = false;
  fillChanges(publicationState(project));
  document.querySelector("#publication-toggle")?.setAttribute("aria-expanded", "true");
}
function closeChanges(focus) {
  if (!ed || ed.changes.hidden) return;
  ed.changes.hidden = true;
  const toggle = document.querySelector("#publication-toggle");
  toggle?.setAttribute("aria-expanded", "false");
  if (focus) toggle?.focus();
}
function closeMenu(focus) {
  if (!ed || ed.menu.hidden) return;
  ed.menu.hidden = true;
  ed.menuButton.setAttribute("aria-expanded", "false");
  if (focus) ed.menuButton.focus();
}
function publicUrl() {
  return publicLink(project.publicId);
}
function share(tab) {
  return shareDialog(project, { changed, flush: () => saveUntilClean(save, () => dirty), tab });
}
async function copyPublicLink() {
  try {
    await navigator.clipboard.writeText(publicUrl());
    notice("Link kopiert: " + publicUrl());
  } catch {
    notice("Link: " + publicUrl(), { persist: true });
  }
}
function openMenu() {
  closeChanges();
  const items = [
    ["house", "Objektangaben & Freigaben", objectDialog],
    ["pencil", "Räume verwalten", () => roomsDialog()],
    ["palette", "Darstellung für Besucher", appearance],
    ["message", `Anfragen (${project.enquiries?.length || 0})`, enquiriesDialog],
    ["send", "Teilen und exportieren", () => share()],
    ["copy", "Öffentlichen Link kopieren", copyPublicLink, !project.published],
    ["external", "Öffentlichen Rundgang öffnen", () => window.open(publicUrl(), "_blank", "noopener"), !project.published],
    ["sparkles", "Mit KI zuordnen", openAi],
    ["key", "KI-Einstellungen", openAiSettings],
    ["server", "Veröffentlichungsziele", () => targetsDialog()],
    ["help", "Hilfe", () => openHelp()],
    ["x", "Veröffentlichung zurücknehmen", unpublishDialog, !project.published],
  ];
  ed.menu.replaceChildren(
    ...items.map(([iconName, label, fn, disabled]) => {
      const b = labeledButton(label, iconName, () => {
        closeMenu(true); // Fokus zurück auf „…“, damit ein Dialog dorthin zurückkehrt
        return fn();
      }, "menu-item");
      b.setAttribute("role", "menuitem");
      b.disabled = !!disabled;
      return b;
    }),
  );
  ed.menu.hidden = false;
  ed.menuButton.setAttribute("aria-expanded", "true");
  ed.menu.querySelector("button:not(:disabled)")?.focus();
}
function menuKeys(e) {
  const entries = [...ed.menu.querySelectorAll("button:not(:disabled)")],
    index = entries.indexOf(document.activeElement);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: entries.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  entries[(next + entries.length) % entries.length].focus();
}
function setBusy() {
  if (!ed) return;
  for (const b of ed.head.querySelectorAll("button, input")) b.disabled = importing;
  ed.list.querySelector(".upload-zone input")?.toggleAttribute("disabled", importing);
}
async function leaveEditor() {
  if (!(await confirmDiscardReview())) return;
  try {
    await saveUntilClean(save, () => dirty);
  } catch (e) {
    if (!saveRejected(e)) {
      notice("Noch nicht gespeichert. Bitte zuerst den Fehler beheben, sonst gehen Änderungen verloren.");
      return;
    }
    if (!(await confirmDiscardDraft(e))) return;
    dirty = false;
  }
  kiReview = null;
  await home();
}
function buildEditor() {
  const root = el("div", null, "editor"),
    head = el("div", null, "editor-head"),
    titleBox = el("div", null, "editor-titlebox"),
    title = el("input", null, "editor-title"),
    meta = el("div", null, "editor-meta"),
    saveOut = el("span", null, "save-status"),
    publication = el("span", null, "publication"),
    actions = el("div", null, "editor-actions"),
    previewButton = iconButton("Vorschau", "eye", () => {
      preview = true;
      render();
    }, "btn btn-secondary btn-collapse"),
    publish = button(null, publishDialog, "btn btn-primary"),
    publishLabel = el("span"),
    menuBox = el("div", null, "menu-box"),
    menuButton = iconButton("Weitere Aktionen", "ellipsis", () => (ed.menu.hidden ? openMenu() : closeMenu(true)), "btn btn-secondary btn-icon"),
    menu = el("div", null, "menu"),
    changes = el("div", null, "popover"),
    alert = el("div", null, "save-alert"),
    grid = el("div", null, "editor-grid"),
    section = (label, cls) => {
      const s = el("section", null, cls);
      s.setAttribute("aria-label", label);
      return s;
    };
  title.value = project.title;
  title.maxLength = 200;
  title.setAttribute("aria-label", "Titel des Rundgangs");
  title.onchange = () => {
    const value = title.value.trim();
    if (!value) {
      title.value = project.title;
      return;
    }
    title.value = project.title = value;
    changed();
  };
  saveOut.setAttribute("role", "status");
  saveOut.setAttribute("aria-live", "polite");
  meta.append(saveOut, el("span", null, "editor-meta-line"), publication);
  titleBox.append(title, meta);
  previewButton.append(el("span", "Vorschau", "btn-label"));
  publish.type = "button";
  publish.append(icon("globe", 16), publishLabel);
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Weitere Aktionen");
  menu.hidden = true;
  menu.onkeydown = menuKeys;
  menuBox.append(menuButton, menu);
  actions.append(previewButton, publish, menuBox);
  changes.id = "publication-changes";
  changes.hidden = true;
  head.append(labeledButton("Rundgänge", "arrow-left", leaveEditor, "btn btn-ghost"), titleBox, actions, changes);
  alert.setAttribute("role", "alert");
  ed = {
    root,
    head,
    title,
    save: saveOut,
    publication,
    publishLabel,
    menuButton,
    menu,
    changes,
    alert,
    list: section("Aufnahmen", "ed-list"),
    pano: section("Panorama", "ed-pano"),
    insp: section("Eigenschaften", "ed-insp"),
    plan: section("Grundriss", "ed-plan"),
    uploads: el("div", null, "upload-results"),
  };
  ed.uploads.setAttribute("role", "status");
  ed.uploads.setAttribute("aria-live", "polite");
  grid.append(ed.list, ed.pano, ed.insp, ed.plan);
  root.append(head, alert, grid);
  app.replaceChildren(root);
}
function renderEditor() {
  keepFocus(() => {
    commitField();
    ed.title.value = project.title;
    renderList();
    renderPano();
    renderInspector();
    renderPlan();
    renderUploads();
    renderSaveState();
    renderPublishState();
    renderReviewBar();
    setBusy();
  });
}
function render() {
  document.body.classList.toggle("editor-mode", !preview);
  if (preview) return tourPreview();
  document.body.classList.remove("tour-mode");
  if (!ed?.root.isConnected) buildEditor();
  renderEditor();
}

/* ── Dialoge ──────────────────────────────────────────────────────────────── */
function dialogList(host, title, items) {
  const box = el("div", null, "dialog-section"),
    list = el("ul");
  list.append(...items.map((text) => el("li", text)));
  box.append(el("p", title, "kicker"), list);
  host.append(box);
}
async function publishDialog() {
  closeChanges();
  try {
    await saveUntilClean(save, () => dirty);
  } catch (e) {
    if (!saveState.failure) notice(e.message); // sonst nennt die Fehlerleiste den Grund
    return;
  }
  const state = publicationState(project),
    warnings = publishWarnings(project),
    blockers = publishBlockers(project);
  const titles = { draft: "Rundgang veröffentlichen?", same: "Erneut veröffentlichen?", diverged: "Änderungen veröffentlichen?" };
  const { dialog, actions, show } = openDialog(titles[state.kind], "dialog-wide");
  dialog.append(
    el("p", project.published
      ? "Der öffentliche Link bleibt gleich. Besucher sehen danach den aktuellen Entwurf."
      : "Es entsteht ein öffentlicher Link. Der Entwurf bleibt getrennt: Spätere Änderungen werden erst nach erneutem Veröffentlichen sichtbar."),
    helpLink("erster-rundgang", { anchor: "8-vorschau-und-veröffentlichen" }),
  );
  if (state.changes.length) dialogList(dialog, "Wird veröffentlicht", state.changes);
  if (warnings.length) {
    const box = el("div", null, "notice-box notice-box--list"),
      text = el("div"),
      list = el("ul");
    list.append(...warnings.map((w) => el("li", w)));
    text.append(el("strong", "Vor dem Veröffentlichen prüfen"), list);
    box.append(icon("alert", 16), text);
    dialog.append(box);
  }
  const targets = await publishTargets(project, {
    onEdit() {
      dialog.close();
      share("upload");
    },
  });
  dialog.append(targets.node);
  const error = el("p", blockers.join(" "), "dialog-error");
  error.setAttribute("role", "alert");
  error.hidden = !blockers.length;
  dialog.append(error);
  const cancel = button("Abbrechen", () => dialog.close(), "btn btn-secondary");
  cancel.type = "button";
  const confirm = labeledButton("Jetzt veröffentlichen", "globe", async () => {
    confirm.disabled = true;
    try {
      const result = await api("projects/" + project.id + "/publish", "POST", { upload: targets.value() });
      const fresh = await api("projects/" + project.id);
      project.published = fresh.published;
      dialog.close();
      renderPublishState();
      notice("Veröffentlicht: " + publicUrl() + (result.job ? " · Upload läuft im Hintergrund." : ""));
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      confirm.disabled = false;
    }
  }, "btn btn-primary");
  confirm.disabled = !!blockers.length;
  actions.append(cancel, confirm);
  show(blockers.length ? cancel : confirm);
}
async function unpublishDialog() {
  const { dialog, actions, show } = openDialog("Veröffentlichung zurücknehmen?");
  dialog.append(el("p", "Der öffentliche Link zeigt danach nur noch einen Hinweis. Eingebettete Rundgänge auf Websites verschwinden ebenfalls. Der Entwurf bleibt erhalten; du kannst jederzeit erneut veröffentlichen."));
  const copy = await unpublishTarget(project);
  if (copy) dialog.append(copy.node);
  const cancel = button("Abbrechen", () => dialog.close(), "btn btn-secondary");
  cancel.type = "button";
  const confirm = button("Veröffentlichung zurücknehmen", async () => {
    confirm.disabled = true;
    try {
      const result = await api("projects/" + project.id + "/unpublish", "POST", copy ? { removeFromTarget: copy.value() } : undefined);
      project.published = null;
      dialog.close();
      renderPublishState();
      notice(unpublishNotice(result, copy));
    } finally {
      confirm.disabled = false;
    }
  }, "btn btn-danger");
  confirm.type = "button";
  actions.append(cancel, confirm);
  show(cancel);
}
function appearanceRow(onEdit) {
  const row = el("div", null, "object-look"),
    text = el("div"),
    look = LOOKS.find((l) => l.key === project.settings.look) || LOOKS[0],
    font = FONTS.find((f) => f.key === project.settings.font) || FONTS[0];
  text.append(el("span", "Darstellung für Besucher", "field-label"), el("strong", `${look.name} · ${font.name}`));
  row.append(icon("palette", 16), text, labeledButton("Ändern", null, onEdit, "btn btn-secondary btn-small"));
  return row;
}
function objectDialog() {
  const { dialog, actions, show } = openDialog("Objektangaben und Freigaben", "dialog-wide dialog-form");
  const set = (key) => (value) => {
    project[key] = value;
    changed();
  };
  const titleField = textField(dialog, "o-title", "Titel für Besucher", project.title, (value) => {
    project.title = ed.title.value = value;
    changed();
  }, { required: true, maxLength: 200 });
  textField(dialog, "o-details", "Miete / Fläche (öffentliche Angaben)", project.details, set("details"), { maxLength: 5000 });
  textField(dialog, "o-address", "Adresse (ohne Hausnummer)", project.address, set("address"), { maxLength: 500 });
  const checks = el("div", null, "dialog-checks");
  for (const [key, label] of [
    ["showDetails", "Miete und Fläche zeigen"],
    ["showAddress", "Adresse zeigen"],
    ["showFloorplan", "Grundriss zeigen"],
    ["enquiriesEnabled", "Anfrageformular aktiv"],
  ])
    checkField(checks, label, project.settings[key], (value) => {
      project.settings[key] = value;
      changed();
    });
  dialog.append(checks, appearanceRow(() => {
    dialog.close();
    appearance();
  }));
  const ids = el("div", null, "insp-pair");
  textField(ids, "o-object", "Helios-Objekt-ID", project.objectId, set("objectId"), { maxLength: 500 });
  textField(ids, "o-unit", "Helios-Einheit-ID", project.unitId, set("unitId"), { maxLength: 500 });
  dialog.append(ids, el("p", "Helios-Objekt- und Einheit-ID werden nicht öffentlich ausgeliefert.", "muted"));
  const done = button("Fertig", () => dialog.close(), "btn btn-primary");
  done.type = "button";
  actions.append(done);
  show(titleField);
}
/** Räume verwalten. focusRoom: gerade angelegter Raum, dessen Name gleich zu vergeben ist. */
function roomsDialog(focusRoom) {
  const { dialog, actions, show } = openDialog("Räume verwalten", "dialog-rooms");
  const rows = el("div", null, "room-table"),
    message = el("p", null, "room-message");
  message.setAttribute("role", "status");
  message.hidden = true;
  const refresh = () => {
    changed();
    renderList();
    renderBadge();
  };
  const fill = () => {
    const head = el("div", null, "room-row room-row--head");
    for (const t of ["Name", "Fläche", "Standorte", ""]) head.append(el("span", t));
    rows.replaceChildren(head);
    for (const room of project.rooms) {
      const row = el("div", null, "room-row"),
        nameBox = el("div"),
        name = el("input"),
        area = el("input"),
        n = project.scenes.filter((s) => s.roomId === room.id).length;
      name.id = "room-" + room.id;
      name.value = room.name;
      name.maxLength = 150;
      name.setAttribute("aria-label", "Raumname");
      name.onchange = () => {
        const value = name.value.trim();
        if (!value) {
          name.value = room.name;
          return;
        }
        name.value = room.name = value;
        refresh();
      };
      nameBox.append(name, el("span", room.source === "ai" ? "Aus KI-Vorschlag" : "Selbst angelegt", "muted"));
      area.value = room.area || "";
      area.maxLength = 50;
      area.placeholder = "z. B. 12 m²";
      area.setAttribute("aria-label", "Fläche von " + room.name);
      area.onchange = () => {
        const value = area.value.trim();
        area.value = value;
        if (value) room.area = value;
        else delete room.area;
        refresh();
      };
      const remove = iconButton(`Raum „${room.name}“ löschen`, "trash", () => {
        const record = removeRoom(project, room.id),
          undo = button("Rückgängig", () => {
            restoreRoom(project, record);
            message.hidden = true;
            refresh();
            fill();
          });
        undo.type = "button";
        message.replaceChildren(`„${room.name}“ gelöscht.${record.scenes.length ? " " + countText(record.scenes.length, "Standort ist", "Standorte sind") + " jetzt ohne Raum." : ""} `, undo);
        message.hidden = false;
        refresh();
        fill();
        undo.focus();
      }, "btn btn-ghost btn-icon");
      row.append(nameBox, area, el("span", countText(n, "Standort", "Standorte")), remove);
      rows.append(row);
    }
    if (!project.rooms.length) rows.append(el("p", "Noch keine Räume.", "muted"));
  };
  const add = labeledButton("Raum anlegen", "plus", () => {
    const room = addRoom(project, crypto.randomUUID());
    if (!room) {
      message.replaceChildren(`Ein Rundgang kann höchstens ${MAX_ROOMS} Räume haben.`);
      message.hidden = false;
      return;
    }
    refresh();
    fill();
    document.getElementById("room-" + room.id)?.select();
  }, "btn btn-secondary");
  fill();
  dialog.append(
    el("p", "Ein Raum fasst mehrere Aufnahmestandorte zusammen. Räume legst du selbst an oder übernimmst sie aus einem KI-Vorschlag. Ohne Raum bleibt ein Standort trotzdem im Rundgang."),
    rows,
    message,
    add,
    el("p", "Löschen entfernt nur die Gruppe. Die Standorte bleiben erhalten und erscheinen unter „Ohne Raum“.", "muted"),
  );
  const done = button("Fertig", () => dialog.close(), "btn btn-primary");
  done.type = "button";
  actions.append(done);
  dialog.addEventListener("close", () => {
    if (project) renderInspector();
  });
  show(focusRoom ? document.getElementById("room-" + focusRoom) : done);
  if (focusRoom) document.getElementById("room-" + focusRoom)?.select();
}
function enquiriesDialog() {
  const { dialog, actions, show } = openDialog("Anfragen", "dialog-wide");
  const list = project.enquiries || [];
  if (!list.length) dialog.append(el("p", "Noch keine Anfragen. Sie erscheinen hier, sobald jemand das Formular im öffentlichen Rundgang absendet.", "muted"));
  for (const q of list) {
    const item = el("article", null, "enquiry");
    item.append(el("h3", q.name), el("p", q.email), el("p", q.message), el("p", new Date(q.createdAt).toLocaleString("de-DE"), "muted"));
    dialog.append(item);
  }
  const done = button("Schließen", () => dialog.close(), "btn btn-primary");
  done.type = "button";
  actions.append(done);
  show(done);
}
// Esc bricht zuerst das Offene ab: Menü, Liste, Platzieren, dann die Hotspot-Bearbeitung.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !project || preview || !ed || document.querySelector("dialog[open]")) return;
  if (!ed.menu.hidden) closeMenu(true);
  else if (!ed.changes.hidden) closeChanges(true);
  else if (placing) setTool(placing);
  else if (calibrating) cancelCalibration();
  else if (hotspotId) {
    document.activeElement?.blur(); // Eingabe im Feld erst übernehmen, dann schließen
    closeHotspot();
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!ed || !project) return;
  if (!ed.menu.hidden && !ed.menu.parentElement.contains(e.target)) closeMenu();
  if (!ed.changes.hidden && !ed.changes.contains(e.target) && !e.target.closest("#publication-toggle")) closeChanges();
});

/** Vorschau des Entwurfs: dieselbe Besucheransicht wie /r/<id>, aus viewer.js. */
function tourPreview() {
  notice("");
  placing = false;
  viewer?.dispose();
  document.body.classList.add("tour-mode");
  viewer = renderTour(app, project, {
    preview: true,
    start: current,
    onScene: (id) => {
      current = id;
    },
    onExit: () => {
      viewer?.dispose();
      viewer = null;
      preview = false;
      render();
    },
  });
}

function appearance() {
  return appearanceDialog(project, {
    onChange: changed,
    onPreview: () => {
      preview = true;
      render();
    },
  });
}
function openAiSettings() {
  return aiSettingsDialog(notice).catch((e) => notice(e.message));
}
// Kopfzeile: eingebettet ausblenden, sonst Helios-Kontext und Icons ergänzen.
{
  document.body.classList.toggle("embedded", embedded);
  const ai = document.querySelector("#ai-settings");
  ai.prepend(icon("key", 16));
  ai.onclick = openAiSettings;
  const targetsButton = document.querySelector("#targets-open");
  targetsButton.prepend(icon("server", 16));
  targetsButton.onclick = () => targetsDialog();
  const helpButton = document.querySelector("#help-open");
  helpButton.prepend(icon("help", 16));
  helpButton.onclick = () => openHelp();
  const contextLine = document.querySelector("#app-context");
  if (unitLabel || objectName) {
    contextLine.textContent = ["Helios", unitLabel, objectName].filter(Boolean).join(" · ");
    contextLine.hidden = false;
  }
  // Der Link zur Übersicht behält den Helios-Kontext.
  const keep = new URLSearchParams();
  for (const key of ["objectId", "unitId", "unitName", "objectName", "embed"])
    if (context.get(key)) keep.set(key, context.get(key));
  document.querySelector("#app-home").href = BASE + "/" + (keep.size ? "?" + keep : "");
  document.querySelector("#app-home").setAttribute("aria-label", "Theoria Rundgänge – zur Übersicht");
}
window.onbeforeunload = (e) => {
  if (dirty || kiReview?.open().length) {
    e.preventDefault();
    e.returnValue = "";
  }
};
await loadShareInfo();
try {
  if (context.get("project")) await load(context.get("project"), context.get("view") === "tour");
  else await home();
} catch (e) {
  app.replaceChildren(el("h1", "Rundgang nicht verfügbar"), el("p", e.message));
}
