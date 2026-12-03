// KI-Einstellungen und KI-Zuordnung (Verwaltung). Anbieter ruft nur der Dienst auf;
// der Browser kennt gespeicherte Schlüssel nicht, er erfährt nur, ob es einen gibt.
import { icon } from "./icons.js";
import { floorIdOf, uid } from "./tour-logic.js";
import { radioGroup } from "./appearance-ui.js";
import { helpLink } from "./help-ui.js";
import { applyAssignment, assignmentSnapshot, canPlace, roomListFull, suggestedRoom, undoAssignment } from "./project-state.js";

function element(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
async function request(url, method = "GET", body, signal) {
  let response;
  try {
    response = await fetch(BASE + url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw Error("Der Dienst ist nicht erreichbar. Bitte die Verbindung prüfen.");
  }
  const data = await response.json().catch(() => null);
  if (!data) throw Error("Der Dienst hat nicht lesbar geantwortet (HTTP " + response.status + ").");
  if (!response.ok) throw Error(data.error || "Anfrage fehlgeschlagen.");
  return data;
}
function button(label, fn, cls = "btn btn-secondary", iconName) {
  const b = element("button", label, cls);
  b.type = "button";
  if (iconName) b.prepend(icon(iconName, 16));
  b.onclick = fn;
  return b;
}
/** Dialog mit Kopfzeile; Schließen über das X oder Esc. `leave` ersetzt das Schließen per X. */
function modal(title, iconName, cls, leave) {
  const dialog = element("dialog", null, cls),
    head = element("div", null, "ai-head"),
    heading = element("h2", title);
  heading.id = uid();
  dialog.setAttribute("aria-labelledby", heading.id);
  const close = button("", () => (leave ? leave() : dialog.close()), "btn btn-ghost btn-icon");
  close.setAttribute("aria-label", "Schließen");
  close.append(icon("x", 18));
  head.append(icon(iconName, 18), heading, close);
  dialog.append(head);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
  return dialog;
}
function field(label, tag = "input") {
  const box = element("div", null, "field"),
    input = element(tag),
    l = element("label", label);
  input.id = uid();
  l.htmlFor = input.id;
  box.append(l, input);
  return { box, input, label: l };
}
function alertBox() {
  const box = element("p", null, "dialog-error");
  box.setAttribute("role", "alert");
  box.hidden = true;
  return {
    box,
    show(message) {
      box.textContent = message;
      box.hidden = !message;
    },
  };
}
function stepHead(number, title) {
  const head = element("div", null, "ai-step-head"),
    no = element("span", String(number), "ai-step-no"),
    label = element("h3", title);
  head.append(no, label);
  return { head, no, label };
}
const sameUrl = (a, b) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
const clock = (iso) =>
  new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const CUSTOM = "__andere__";
/**
 * Vorbelegung der Modellwahl: nur, was in der Liste steht. Eine gespeicherte Kennung
 * außerhalb der Liste bleibt nur für das gespeicherte Ziel stehen, nicht für eine neue Adresse.
 */
export function presetModel(models, saved, sameTarget) {
  if (saved && models.some((m) => m.id === saved)) return { select: saved, custom: "" };
  if (saved && sameTarget) return { select: CUSTOM, custom: saved };
  return { select: "", custom: "" };
}

export async function aiSettingsDialog(notice, onDone) {
  const settings = await request("/api/ai/settings");
  const dialog = modal("KI-Einstellungen", "key", "ai-settings");
  dialog.querySelector(".ai-head h2").after(helpLink("ki-einrichten"));
  const state = {
    provider: settings.provider,
    check: "idle", // idle, checking, ok, error
    models: [],
    hidden: 0,
    keyUsed: "",
    checkedAt: "",
    code: "",
    error: "",
  };
  let running = null;
  const stopCheck = () => {
    running?.abort();
    running = null;
  };
  dialog.addEventListener("close", () => {
    stopCheck();
    onDone?.();
  });
  const provider = () => settings.providers.find((p) => p.id === state.provider);

  // Schritt 1
  const step1 = stepHead(1, "Anbieter");
  const items = settings.providers.map((p) => {
    const b = element("button", null, "ai-provider");
    b.append(element("span", p.name, "ai-provider-name"), element("span", p.note, "ai-provider-note"));
    return { key: p.id, button: b };
  });
  const group = radioGroup("Anbieter", "ai-providers", items, (id) => {
    if (id === state.provider) return;
    state.provider = id;
    key.input.value = "";
    reset();
  });
  group.select(state.provider);

  // Schritt 2
  const step2 = stepHead(2, "API-Schlüssel");
  const url = field("Server-Adresse (OpenAI-kompatible Schnittstelle)");
  url.input.placeholder = "http://ollama:11434/v1";
  url.input.value = settings.baseUrl;
  url.input.spellcheck = false;
  const urlHint = element(
    "p",
    "Zum Beispiel Ollama, LM Studio, vLLM oder LocalAI. Im selben Docker-Netzwerk den Dienstnamen verwenden, z. B. http://ollama:11434/v1; läuft der Server direkt auf dem Rechner: http://host.docker.internal:11434/v1. „localhost“ zeigt im Container auf den Container selbst.",
    "field-hint",
  );
  url.box.append(urlHint, helpLink("ki-einrichten", { label: "Anleitung: Lokales Modell", anchor: "lokales-modell-ohne-cloud" }));
  const key = field("API-Schlüssel");
  key.input.type = "password";
  key.input.autocomplete = "new-password";
  key.input.spellcheck = false;
  const check = button("Schlüssel prüfen", () => runCheck());
  const keyRow = element("div", null, "ai-key-row");
  keyRow.append(key.input, check);
  key.box.append(keyRow);
  const status = element("p", null, "ai-status");
  status.setAttribute("role", "status");
  const statusIcon = element("span"),
    statusText = element("span");
  status.append(statusIcon, statusText);
  const keyNote = element("p", "Bleibt auf diesem Server, wird verschlüsselt gespeichert und nie wieder angezeigt. ", "field-hint");
  const keyHelp = element("a", "Wo bekomme ich einen Schlüssel?");
  keyHelp.target = "_blank";
  keyHelp.rel = "noopener noreferrer";
  keyNote.append(keyHelp);
  const withheld = element("p", null, "ai-note");
  const localNote = element("div", null, "notice-box");
  localNote.append(
    icon("info", 15),
    element(
      "span",
      "Bilder verlassen dein Netzwerk nicht, und es fallen keine API-Kosten an. Dafür braucht der Rechner genug Grafikspeicher (für Bildmodelle meist 8–24 GB), eine Auswertung dauert länger, und kleinere Modelle ordnen Grundrisse oft ungenauer zu. Vorschläge deshalb besonders sorgfältig prüfen.",
    ),
  );

  // Schritt 3
  const step3 = stepHead(3, "Modell");
  const update = button("Liste aktualisieren", () => runCheck(), "btn btn-ghost ai-list-refresh", "refresh");
  step3.head.append(update);
  const select = element("select");
  select.id = uid();
  select.setAttribute("aria-label", "KI-Modell");
  const custom = field("Eigene Modellkennung");
  custom.input.placeholder = "Modellkennung aus deinem API-Zugang";
  custom.input.spellcheck = false;
  const listNote = element("p", null, "field-hint");

  const closing = element(
    "p",
    "Speichern löst keine Auswertung aus. Bilder werden erst nach ausdrücklicher Bestätigung übertragen; je nach Anbieter entstehen API-Kosten.",
    "field-hint",
  );
  const problem = alertBox();
  const remove = button("Schlüssel entfernen", removeKey, "btn btn-ghost ai-remove");
  const actions = element("div", null, "dialog-actions");
  actions.append(
    remove,
    button("Abbrechen", () => dialog.close()),
    button("Speichern", saveAll, "btn btn-primary"),
  );
  const section = (...children) => {
    const s = element("section", null, "ai-step");
    s.append(...children);
    return s;
  };
  const section3 = section(step3.head, select, custom.box, listNote);
  dialog.append(
    section(step1.head, group.group),
    section(step2.head, url.box, key.box, status, keyNote, withheld, localNote),
    section3,
    closing,
    problem.box,
    actions,
  );

  const isLocal = () => !!provider().local;
  const address = () => url.input.value.trim();
  const keyStored = () =>
    isLocal()
      ? settings.savedKeys.local && sameUrl(address(), settings.keyBoundUrl)
      : settings.savedKeys[state.provider];
  /** Gilt noch die gespeicherte Verbindung? Dann lässt sie sich ohne neue Prüfung behalten. */
  const unchanged = () =>
    state.provider === settings.provider &&
    !key.input.value.trim() &&
    (!isLocal() || sameUrl(address(), settings.baseUrl)) &&
    (isLocal() ? !!settings.baseUrl : keyStored());
  // Ohne Leserecht auf die Liste bleibt der Ausweg über die eigene Modellkennung.
  const listReady = () => state.check === "ok" || state.code === "forbidden";
  const chosenModel = () =>
    select.value === CUSTOM ? custom.input.value.trim() : select.value;

  function fillModels() {
    const sameProvider = state.provider === settings.provider;
    select.replaceChildren();
    const option = (value, label, parent = select) => {
      const o = element("option", label);
      o.value = value;
      parent.append(o);
    };
    if (listReady()) {
      option("", "Modell wählen …");
      if (state.models.length) {
        const list = element("optgroup");
        list.label = isLocal() ? "Auf dem Server installiert" : "Modelle deines Kontos";
        for (const m of state.models) option(m.id, m.label === m.id ? m.id : m.label + " · " + m.id, list);
        select.append(list);
      }
      const other = element("optgroup");
      other.label = "Sonstiges";
      option(CUSTOM, "Andere Modellkennung eingeben …", other);
      select.append(other);
      const preset = presetModel(
        state.models,
        sameProvider ? settings.model : "",
        settings.configured && (!isLocal() || sameUrl(address(), settings.baseUrl)),
      );
      select.value = preset.select;
      if (preset.custom) custom.input.value = preset.custom;
    } else if (unchanged() && settings.model) option(settings.model, settings.model);
    else option("", "Modelle erscheinen nach der Prüfung");
  }
  function statusLine() {
    if (state.check === "checking")
      return ["loader", isLocal() ? "Verbindung wird geprüft und Modellliste abgerufen …" : "Verbindung zu " + provider().name + " wird geprüft und Modellliste abgerufen …"];
    if (state.check === "error") return ["alert", state.error];
    if (state.check === "ok") {
      const first = isLocal()
        ? "Server erreichbar"
        : state.keyUsed === "new"
          ? "Neuer Schlüssel gültig"
          : "Gespeicherter Schlüssel gültig";
      const n = state.models.length;
      return ["check", first + " · " + (n === 1 ? "1 Modell" : n + " Modelle") + " gefunden · geprüft " + clock(state.checkedAt)];
    }
    if (key.input.value.trim() && keyStored())
      return ["info", "Neuer Schlüssel eingegeben – bitte prüfen, bevor du speicherst."];
    if (unchanged()) return ["info", "Gespeichert. Prüfen lädt die aktuelle Modellliste."];
    return [
      "info",
      isLocal()
        ? "Noch nicht geprüft. Nach der Prüfung erscheinen die auf dem Server installierten Modelle."
        : "Noch nicht geprüft. Nach der Prüfung lädt die Anwendung die Modelle, die dein Konto nutzen darf.",
    ];
  }
  function refresh() {
    const local = isLocal();
    step2.label.textContent = local ? "Verbindung" : "API-Schlüssel";
    url.box.hidden = !local;
    key.label.textContent = local ? "API-Schlüssel (optional, nur falls der Server einen verlangt)" : "API-Schlüssel";
    key.input.placeholder = keyStored() ? "Gespeichert · nicht auslesbar" : local ? "optional" : provider().keyHint;
    check.textContent =
      state.check === "checking" ? "Wird geprüft …" : local ? "Verbindung prüfen" : "Schlüssel prüfen";
    check.setAttribute("aria-busy", String(state.check === "checking"));
    const [name, text] = statusLine();
    statusIcon.replaceChildren(icon(name, 14));
    statusText.textContent = text;
    status.dataset.state = state.check;
    keyNote.hidden = local;
    keyHelp.href = provider().keyHelp || "#";
    localNote.hidden = !local;
    const moved = local && settings.savedKeys.local && !keyStored() && !key.input.value.trim();
    withheld.hidden = !moved;
    withheld.textContent = moved
      ? "Der gespeicherte Schlüssel gehört zu " + settings.keyBoundUrl + " und wird an diese Adresse nicht mitgeschickt. Trag ihn neu ein, wenn der Server einen verlangt."
      : "";
    const ready = listReady();
    step2.no.dataset.state = state.check === "ok" ? "done" : "active";
    step3.no.dataset.state = ready ? "active" : "idle";
    section3.classList.toggle("is-waiting", !ready);
    select.disabled = !ready;
    update.hidden = state.check !== "ok";
    custom.box.hidden = select.value !== CUSTOM;
    listNote.hidden = !ready;
    if (ready) {
      const parts = [local ? "Liste der auf dem Server installierten Modelle." : "Liste aus deinem " + provider().name + "-Konto."];
      if (state.hidden)
        parts.push((state.hidden === 1 ? "1 Modell" : state.hidden + " Modelle") + " ohne Bildeingabe ausgeblendet.");
      if (state.provider !== "anthropic")
        parts.push("Ob ein Modell Bilder verarbeitet, sagt die Liste nicht: Wähle ein Modell mit Bildeingabe.");
      if (local) parts.push("Weitere Modelle installierst du auf dem Server selbst.");
      listNote.textContent = parts.join(" ");
    }
    remove.hidden = !(local ? settings.savedKeys.local : settings.savedKeys[state.provider]);
  }
  function reset() {
    stopCheck();
    Object.assign(state, { check: "idle", models: [], hidden: 0, code: "", error: "" });
    problem.show("");
    custom.input.value = "";
    fillModels();
    refresh();
  }
  async function runCheck() {
    if (state.check === "checking") return;
    problem.show("");
    const controller = new AbortController();
    running = controller;
    Object.assign(state, { check: "checking", models: [], hidden: 0, code: "", error: "" });
    fillModels();
    refresh();
    try {
      const result = await request(
        "/api/ai/check",
        "POST",
        {
          provider: state.provider,
          apiKey: key.input.value.trim() || undefined,
          baseUrl: isLocal() ? address() : undefined,
        },
        controller.signal,
      );
      if (running !== controller) return;
      if (result.ok) Object.assign(state, result, { check: "ok" });
      else Object.assign(state, { check: "error", code: result.code, error: result.error });
    } catch (e) {
      if (running !== controller) return;
      Object.assign(state, { check: "error", code: "service", error: e.message });
    }
    running = null;
    fillModels();
    refresh();
  }
  async function saveAll() {
    problem.show("");
    if (!isLocal() && !key.input.value.trim() && !keyStored())
      return problem.show("Bitte einen API-Schlüssel eingeben und prüfen.");
    if (isLocal() && !address()) return problem.show("Bitte die Server-Adresse eingeben.");
    if (!listReady() && !unchanged())
      return problem.show(isLocal() ? "Bitte die Verbindung zuerst prüfen." : "Bitte den Schlüssel zuerst prüfen.");
    const model = chosenModel();
    if (!model) return problem.show("Bitte ein Modell wählen.");
    try {
      await request("/api/ai/settings", "PUT", {
        provider: state.provider,
        apiKey: key.input.value.trim() || undefined,
        baseUrl: isLocal() ? address() : undefined,
        model,
      });
    } catch (e) {
      return problem.show(e.message);
    }
    key.input.value = "";
    dialog.close();
    notice("KI-Einstellungen gespeichert");
  }
  async function removeKey() {
    problem.show("");
    try {
      await request("/api/ai/settings", "PUT", { provider: state.provider, removeKey: true });
    } catch (e) {
      return problem.show(e.message);
    }
    dialog.close();
    notice("API-Schlüssel entfernt");
  }
  key.input.oninput = url.input.oninput = reset;
  select.onchange = () => {
    problem.show("");
    custom.box.hidden = select.value !== CUSTOM;
    if (select.value === CUSTOM) custom.input.focus();
  };
  for (const input of [key.input, url.input])
    input.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      runCheck();
    };
  fillModels();
  refresh();
  items.find((i) => i.key === state.provider).button.focus();
}

/** Verkleinert auf die längste Kante, auch bei hochformatigen Grundrissen. */
export const fitScale = (width, height, size) => Math.min(1, size / Math.max(width, height));
async function smallerImage(source, size) {
  const blob = await (await fetch(source)).blob();
  const bitmap = await createImageBitmap(blob);
  const scale = fitScale(bitmap.width, bitmap.height, size),
    canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
/** Bilder für die Übertragung, einzige Stelle im Browser: liest die Dateien und verkleinert sie. */
async function preparedImages(project, signal, progress) {
  const scenes = [];
  for (const [i, s] of project.scenes.entries()) {
    signal.throwIfAborted();
    progress("Bilder werden vorbereitet (" + (i + 1) + " von " + project.scenes.length + ") …");
    scenes.push({ id: s.id, image: await smallerImage(s.image, 2048) });
  }
  const floors = [];
  for (const f of plansOf(project)) {
    signal.throwIfAborted();
    floors.push({ id: f.id, image: await smallerImage(f.image, 1800) });
  }
  return { scenes, floors };
}
const plansOf = (project) => project.floors.filter((f) => f.image);

export const sceneLimitText = (count, max) =>
  count > max
    ? "Dieser Rundgang hat " + count + " Aufnahmen. Ein KI-Lauf wertet höchstens " + max + " aus."
    : "";
export const confidenceWord = (c) => (c >= 0.75 ? "hoch" : c >= 0.55 ? "mittel" : "niedrig");
const floorName = (project, id) => project.floors.find((f) => f.id === id)?.name || "?";
/** Text für die Grundrisse in Übertragungsliste und Zustimmung. */
export function plansText(project) {
  const plans = plansOf(project);
  return plans.length > 1
    ? plans.length + " Grundrisse (" + plans.map((f) => f.short || f.name).join(", ") + ")"
    : "den Grundriss";
}
/** Hinweis, wenn Übernehmen den Standort in ein anderes Geschoss zieht; sonst leer. */
export function floorMoveText(project, scene, item) {
  if (!scene.plan || item.x === null || floorIdOf(project, scene) === item.floorId) return "";
  return (
    "Zieht beim Übernehmen von " +
    floorName(project, floorIdOf(project, scene)) +
    " nach " +
    floorName(project, item.floorId) +
    "." +
    (scene.calib ? " Die Kalibrierung des Standorts entfällt, es gilt die des Zielgeschosses." : "")
  );
}
/** Hinweise vor dem Übernehmen: was geht verloren, was gilt nicht mehr. */
export function acceptNotes(review, entry) {
  const { project } = review;
  const { item } = entry;
  const scene = review.sceneOf(entry);
  if (item.x !== null && !canPlace(project, item))
    return "Das Geschoss dieses Vorschlags gibt es nicht mehr oder es hat keinen Grundriss: Möglich ist nur Name und Raum.";
  const notes = [];
  if (scene.plan && scene.planSource !== "ai" && item.x !== null)
    notes.push("Übernehmen ersetzt deine gesetzte Position, dazu Name und Raum.");
  const move = floorMoveText(project, scene, item);
  if (move) notes.push(move);
  if (review.planReplaced(entry))
    notes.push("Der Grundriss wurde seit der Auswertung ersetzt; die Position kann abweichen.");
  return notes.join(" ");
}
const positionText = (project, item, number) =>
  item.x === null
    ? "Keine belastbare Position"
    : "Gestrichelter Punkt " +
      number +
      " · " +
      floorName(project, item.floorId) +
      " · etwa " +
      Math.round(item.x * 100) +
      " % von links, " +
      Math.round(item.y * 100) +
      " % von oben";
function roomTag(project, item) {
  const room = suggestedRoom(project, item);
  return element("span", room ? room.name : item.roomName + " · neu", "tag tag-neutral");
}
function confidenceLine(item) {
  const conf = element("p", null, "ai-item-line ai-conf");
  const meter = element("span", null, "ai-meter"),
    fill = element("span");
  fill.style.width = Math.round(item.confidence * 100) + "%";
  meter.append(fill);
  conf.append(
    meter,
    "Selbsteinschätzung " + confidenceWord(item.confidence) + " ",
    element("span", "(KI-Angabe " + Math.round(item.confidence * 100) + " %)", "ai-conf-note"),
  );
  return conf;
}
const DECISION_TEXT = { accepted: "Übernommen", name: "Name und Raum übernommen", rejected: "Abgelehnt" };
/** Was wirklich geschah; bei voller Raumliste kam kein Raum dazu. */
export function decisionText(entry) {
  if (!entry.roomFull) return DECISION_TEXT[entry.decision];
  return (entry.decision === "accepted" ? "Übernommen" : "Name übernommen") + ", kein Raum: Die Raumliste ist voll";
}

/**
 * Stand einer Prüfung, den Liste und Grundriss-Prüfmodus teilen. Entscheidungen laufen nur
 * über decide und damit über applyAssignment: Ohne Entscheidung ändert sich am Entwurf nichts.
 */
export function createReview(project, response, onApply) {
  const entries = response.assignments.flatMap((item) => {
    const index = project.scenes.findIndex((s) => s.id === item.sceneId);
    return index < 0
      ? []
      : [{ item, sceneId: item.sceneId, number: String(index + 1).padStart(2, "0"), decision: "" }];
  });
  const sceneOf = (entry) => project.scenes.find((s) => s.id === entry.sceneId);
  const plansAtStart = new Map(project.floors.map((f) => [f.id, f.image]));
  let applied = 0;
  const undo = (entry) => {
    const scene = sceneOf(entry);
    const { before } = entry;
    Object.assign(entry, { decision: "", before: null, roomFull: false });
    if (!before) return;
    applied--;
    if (scene) undoAssignment(project, scene, before);
    onApply();
  };
  return {
    project,
    response,
    entries,
    sceneOf,
    open: () => entries.filter((e) => !e.decision && sceneOf(e)),
    entryFor: (sceneId) => entries.find((e) => e.sceneId === sceneId) || null,
    applied: () => applied,
    planReplaced: (entry) =>
      entry.item.x !== null &&
      project.floors.some((f) => f.id === entry.item.floorId && f.image !== plansAtStart.get(f.id)),
    decide(entry, mode) {
      const scene = sceneOf(entry);
      const before = scene && mode !== "reject" ? assignmentSnapshot(project, scene) : null;
      entry.roomFull = !!before && roomListFull(project, entry.item);
      entry.decision = scene ? applyAssignment(project, scene, entry.item, mode, response) : "rejected";
      if (before) {
        entry.before = before;
        applied++;
        onApply();
      }
      return entry.decision;
    },
    undo,
    undoAll() {
      for (const entry of [...entries].reverse()) if (entry.before) undo(entry);
    },
  };
}

/** Leiste über dem Editor im Grundriss-Prüfmodus. */
export function reviewBar(review, { onRejectRest, onEnd }) {
  const bar = element("div", null, "ai-review-bar");
  const total = review.entries.length,
    open = review.open().length;
  const text = element("span", null, "ai-review-bar-text");
  text.setAttribute("role", "status");
  text.append(
    element("strong", "KI-Vorschläge prüfen"),
    " · " + (total - open) + " von " + total + " entschieden. Gestrichelte Punkte sind Vorschläge, noch nicht übernommen. Es wird nichts veröffentlicht.",
  );
  const end = button("Prüfung beenden", onEnd, "btn btn-primary");
  end.id = "ki-review-end";
  bar.append(icon("sparkles", 18), text);
  if (open) bar.append(button("Offene verwerfen", onRejectRest));
  bar.append(end);
  return bar;
}
/** KI-Karte im Inspektor für den gewählten Standort. */
export function reviewCard(review, entry, onDecide, onUndo) {
  const { project } = review;
  const { item, number } = entry;
  const card = element("div", null, "insp-card ai-card");
  const head = element("div", null, "ai-card-head");
  head.append(icon("sparkles", 16), element("span", "KI-Vorschlag für Standort " + number, "kicker"));
  if (entry.decision) head.append(element("span", decisionText(entry), "tag tag-neutral"));
  const facts = element("dl", null, "ai-card-facts");
  const fact = (label, value) => {
    const box = element("div");
    const dd = element("dd");
    dd.append(value);
    box.append(element("dt", label), dd);
    facts.append(box);
  };
  fact("Raum", roomTag(project, item));
  fact("Name", item.name);
  fact("Position", positionText(project, item, number));
  card.append(head, facts, confidenceLine(item));
  card.append(element("p", "Begründung: " + item.reason, "ai-item-reason"));
  const notes = entry.decision ? "" : acceptNotes(review, entry);
  if (notes) card.append(element("p", notes, "ai-note"));
  card.append(element("p", "Schätzung anhand von Bildmerkmalen, keine Vermessung. Vergleiche mit dem Panorama.", "field-hint"));
  if (!entry.decision) {
    const actions = element("div", null, "ai-item-actions");
    const nameOnly = button("Nur Name und Raum", () => onDecide(entry, "name"));
    if (item.x === null || canPlace(project, item)) {
      const accept = button("Übernehmen", () => onDecide(entry, "all"), "btn btn-primary", "check");
      accept.id = "ki-card-accept";
      actions.append(accept);
    } else nameOnly.id = "ki-card-accept";
    actions.append(nameOnly, button("Ablehnen", () => onDecide(entry, "reject"), "btn btn-ghost btn-quiet"));
    card.append(actions);
  } else card.append(button("Rückgängig", () => onUndo(entry), "btn btn-secondary", "restore"));
  return card;
}

export async function aiAssignmentDialog(project, save, onApply, notice, onPlanReview) {
  if (!plansOf(project).length)
    throw Error("Bitte zuerst einen Grundriss hochladen.");
  if (!project.scenes.length || project.scenes.some((s) => !s.image))
    throw Error("Bitte jedem Panorama zuerst ein Bild zuweisen.");
  let settings = await request("/api/ai/settings");
  if (!settings.configured) {
    notice("Für die KI-Zuordnung zuerst die KI einrichten.");
    await aiSettingsDialog(notice);
    return;
  }
  // In der Prüfung sind offene Vorschläge bezahlt: Verlassen fragt dann nach.
  let mustAsk = () => false;
  let askLeave = () => {};
  const leave = () => (mustAsk() ? askLeave() : dialog.close());
  const dialog = modal("Standorte mit KI zuordnen", "sparkles", "ai-dialog", leave);
  dialog.querySelector(".ai-head h2").after(helpLink("ki-zuordnung"));
  const blockEscape = (e) => {
    if (!mustAsk()) return;
    e.preventDefault();
    askLeave();
  };
  // keydown, weil Browser ein zweites Esc ohne Eingabe dazwischen sonst nicht abbrechbar melden.
  dialog.addEventListener("keydown", (e) => e.key === "Escape" && blockEscape(e));
  dialog.addEventListener("cancel", blockEscape);
  const count = project.scenes.length;
  const limitText = () => sceneLimitText(count, settings.maxScenes);
  let controller = null;
  let review = null;
  let handedOver = false;
  dialog.addEventListener("close", () => {
    controller?.abort();
    const applied = review?.applied();
    if (applied && !handedOver)
      notice(
        (applied === 1 ? "1 Vorschlag" : applied + " Vorschläge") +
          " übernommen · Positionen bleiben verschiebbar",
        { undo: review.undoAll },
      );
  });

  // Einführung
  const intro = element("div", null, "ai-view");
  const listCard = (title, lines) => {
    const card = element("div", null, "ai-list-card"),
      list = element("ul");
    for (const line of lines) list.append(element("li", line));
    card.append(element("p", title, "kicker"), list);
    return card;
  };
  const plans = plansOf(project);
  const lists = element("div", null, "ai-lists");
  lists.append(
    listCard("Wird übertragen", [
      plans.length > 1
        ? plans.length + " Grundrisse mit Geschossnamen (" + plans.map((f) => f.name).join(", ") + "), verkleinert"
        : "Grundriss, verkleinert",
      (count === 1 ? "1 Panorama" : count + " Panoramen") + ", verkleinert (max. 2048 px)",
      "Interne Kennungen und aktuelle Namen",
      "Namen der angelegten Räume und Geschosse",
      "Deine Hinweise (optional)",
    ]),
    listCard("Wird nicht übertragen", [
      "Adresse und Objektangaben",
      "Anfragen von Interessenten",
      "Helios-Kennungen",
    ]),
  );
  const task = element("details"),
    taskText = element("p", settings.task);
  task.append(element("summary", "Welche Aufgabe bekommt die KI?"), taskText);
  const hints = field("Zusätzliche Hinweise (optional)", "textarea");
  hints.input.rows = 2;
  hints.input.maxLength = 4000;
  hints.input.placeholder =
    "Zum Beispiel: Zwei Aufnahmen zeigen dasselbe Schlafzimmer; Eingang rechts oben.";
  const modelLine = element("p", null, "ai-model-line");
  const modelName = element("strong");
  modelLine.append(
    "Modell: ",
    modelName,
    button("ändern", () => aiSettingsDialog(notice, reloadSettings), "btn btn-ghost"),
  );
  const consentBox = element("label", null, "ai-consent"),
    consent = element("input"),
    consentText = element("span");
  consent.type = "checkbox";
  consentBox.append(consent, consentText);
  const failure = alertBox();
  const run = button("Zuordnung vorschlagen", start, "btn btn-primary", "sparkles");
  const introActions = element("div", null, "dialog-actions");
  introActions.append(button("Abbrechen", () => dialog.close()), run);
  intro.append(
    element(
      "p",
      "Die KI vergleicht Fenster, Türen, Küche, Bad und Raumverbindungen mit dem Grundriss und schlägt Raum, Geschoss, Namen und ungefähre Aufnahmeorte vor. Das sind Schätzungen, keine vermessenen Kamerapositionen. Du entscheidest einzeln, was übernommen wird – veröffentlicht wird nichts automatisch.",
    ),
    lists,
    task,
    hints.box,
    modelLine,
    consentBox,
    failure.box,
    introActions,
  );
  function describeTarget() {
    const local = settings.provider === "local";
    modelName.textContent = settings.model;
    const what =
      "Ich möchte " +
      plansText(project) +
      " und " +
      (count === 1 ? "1 verkleinertes Panorama" : count + " verkleinerte Panoramen");
    consentText.textContent = local
      ? what + " an den lokalen KI-Server " + settings.baseUrl + " übertragen."
      : what + " zur Auswertung an " + settings.providerName + " übertragen. Dabei können API-Kosten entstehen.";
  }
  const syncRun = () => {
    consent.disabled = !!limitText();
    run.disabled = !consent.checked || !settings.configured || !!limitText();
  };
  consent.onchange = syncRun;
  async function reloadSettings() {
    if (!dialog.isConnected) return;
    const next = await request("/api/ai/settings").catch(() => settings);
    if (next.target !== settings.target) consent.checked = false; // Zustimmung gilt für ein Ziel
    settings = next;
    describeTarget();
    syncRun();
  }

  // Läuft
  const busy = element("div", null, "ai-view ai-running");
  const progress = element("p", null, "ai-progress");
  progress.setAttribute("role", "status");
  const bar = element("div", null, "ai-bar");
  bar.append(element("span"));
  const cancel = button("Abbrechen", () => controller?.abort());
  const busyActions = element("div", null, "dialog-actions");
  busyActions.append(cancel);
  busy.append(
    progress,
    bar,
    element("p", "Noch wurde nichts am Projekt verändert. Schließt du das Fenster, wird die Auswertung abgebrochen.", "field-hint"),
    busyActions,
  );

  // Prüfung
  const reviewView = element("div", null, "ai-view");
  dialog.append(intro, busy, reviewView);
  const show = (view) => {
    for (const v of [intro, busy, reviewView]) v.hidden = v !== view;
  };

  const signature = () =>
    JSON.stringify([project.scenes.map((s) => [s.id, s.image]), project.floors.map((f) => [f.id, f.image])]);
  async function start() {
    if (!consent.checked || limitText()) return;
    failure.show("");
    controller = new AbortController();
    const { signal } = controller;
    show(busy);
    cancel.focus();
    progress.textContent = "Entwurf wird gespeichert …";
    try {
      await save();
      const before = signature();
      const images = await preparedImages(project, signal, (text) => (progress.textContent = text));
      signal.throwIfAborted();
      progress.textContent =
        settings.provider === "local"
          ? "Der lokale Server wertet aus. Das kann einige Minuten dauern …"
          : settings.providerName + " wertet aus …";
      const response = await request(
        "/api/projects/" + project.id + "/ai/suggest",
        "POST",
        { consent: true, consentTarget: settings.target, hints: hints.input.value, ...images },
        signal,
      );
      if (signature() !== before)
        throw Error("Die Bilder wurden inzwischen geändert. Bitte erneut auswerten.");
      showReview(response);
    } catch (e) {
      if (!dialog.isConnected) return;
      failure.show(signal.aborted ? "Auswertung abgebrochen. Es wurde nichts verändert." : "Auswertung fehlgeschlagen: " + e.message);
      consent.checked = false; // Jede Übertragung wird neu bestätigt.
      syncRun();
      show(intro);
      consent.focus();
    } finally {
      controller = null;
    }
  }

  function showReview(response) {
    review = createReview(project, response, onApply);
    const { entries } = review;
    const list = element("div", null, "ai-items");
    const openTag = element("span", null, "tag tag-accent");
    const head = element("div", null, "ai-review-head");
    const reviewState = element("span", "Noch keine Projektpositionen verändert.", "ai-review-state");
    head.append(openTag, reviewState, element("span", response.model, "ai-review-model"));

    let shown = entries.find((e) => e.item.x !== null)?.item.floorId || plans[0].id;
    if (!plans.some((f) => f.id === shown)) shown = plans[0].id;
    const plan = element("div", null, "ai-plan");
    const planImage = element("img");
    const lines = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    lines.setAttribute("viewBox", "0 0 100 100");
    lines.setAttribute("preserveAspectRatio", "none");
    lines.setAttribute("aria-hidden", "true");
    lines.classList.add("ai-plan-lines");
    const pins = element("div", null, "ai-plan-pins");
    pins.setAttribute("aria-hidden", "true");
    plan.append(planImage, lines, pins);
    const side = element("div", null, "ai-plan-side");
    const tabs = element("div", null, "ai-floor-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Geschoss im Grundriss");
    const tabButtons = plans.map((f) => {
      const b = button(f.name, () => {
        shown = f.id;
        drawPlan();
      }, "btn btn-secondary");
      b.dataset.floor = f.id;
      return b;
    });
    tabs.append(...tabButtons);
    tabs.hidden = plans.length < 2;
    side.append(
      tabs,
      plan,
      element("p", "Grau: aktuelle Positionen. Gestrichelt: Vorschläge. Ausgewählte Vorschläge zeigen eine Linie von der aktuellen zur vorgeschlagenen Position.", "field-hint"),
    );

    const pin = (x, y, text, cls) => {
      const p = element("span", text, "ai-pin " + cls);
      p.style.left = x * 100 + "%";
      p.style.top = y * 100 + "%";
      pins.append(p);
    };
    function drawPlan() {
      const floor = plans.find((f) => f.id === shown);
      if (planImage.getAttribute("src") !== floor.image) planImage.src = floor.image;
      planImage.alt = "Grundriss " + floor.name + " mit aktuellen und vorgeschlagenen Positionen";
      for (const b of tabButtons) b.setAttribute("aria-pressed", String(b.dataset.floor === shown));
      pins.replaceChildren();
      lines.replaceChildren();
      for (const e of entries) {
        const { item, number } = e;
        const scene = review.sceneOf(e);
        if (!scene) continue;
        const open = !e.decision;
        const here = !!scene.plan && floorIdOf(project, scene) === shown;
        if (here && e.decision !== "accepted") pin(scene.plan.x, scene.plan.y, number, "ai-pin--current");
        if (item.x === null || item.floorId !== shown || e.decision === "rejected" || e.decision === "name") continue;
        pin(item.x, item.y, number, open ? "ai-pin--suggested" : "ai-pin--accepted");
        if (open && e.checkbox.checked && here) {
          const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
          for (const [k, v] of Object.entries({
            x1: scene.plan.x * 100,
            y1: scene.plan.y * 100,
            x2: item.x * 100,
            y2: item.y * 100,
          }))
            line.setAttribute(k, String(v));
          lines.append(line);
        }
      }
    }

    const picked = element("span", null, "ai-picked");
    picked.setAttribute("role", "status");
    const reviewProblem = alertBox();
    function counts() {
      const open = review.open().length;
      const chosen = review.open().filter((e) => e.checkbox.checked).length;
      const applied = review.applied();
      openTag.textContent = open
        ? open === 1 ? "1 offener Vorschlag" : open + " offene Vorschläge"
        : "Alle entschieden";
      reviewState.textContent = applied
        ? (applied === 1 ? "1 Vorschlag" : applied + " Vorschläge") + " übernommen."
        : "Noch keine Projektpositionen verändert.";
      picked.textContent = chosen + " ausgewählt · Übernommene Positionen bleiben verschiebbar";
      applyChosen.disabled = !open;
      planButton.hidden = !open || !onPlanReview;
    }
    function decide(entry, mode) {
      reviewProblem.show("");
      leaveBox.hidden = true;
      review.decide(entry, mode);
      drawEntry(entry);
    }
    function drawEntry(entry) {
      const { decision } = entry;
      if (decision) {
        entry.tick.replaceChildren(icon(decision === "rejected" ? "x" : "check", 16));
        entry.actions.replaceChildren(
          element("span", decisionText(entry), "tag tag-neutral"),
          button("Rückgängig", () => {
            review.undo(entry);
            drawEntry(entry);
            drawPlan();
            counts();
            entry.primary.focus();
          }, "btn btn-ghost btn-quiet"),
        );
      } else {
        entry.checkbox.checked = false;
        entry.tick.replaceChildren(entry.checkbox);
        entry.actions.replaceChildren(...entry.buttons);
      }
      const notes = decision ? "" : acceptNotes(review, entry);
      entry.move.textContent = notes;
      entry.move.hidden = !notes;
      if (decision) entry.card.dataset.decision = decision;
      else delete entry.card.dataset.decision;
    }
    function after(entry) {
      drawPlan();
      counts();
      const next = entries.slice(entries.indexOf(entry) + 1).concat(entries).find((e) => !e.decision);
      (next ? next.primary : closeReview).focus();
    }

    for (const entry of entries) {
      const { item, number } = entry;
      const scene = review.sceneOf(entry);
      const card = element("article", null, "ai-item");
      const tick = element("span", null, "ai-tick");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.setAttribute("aria-label", "Vorschlag " + number + " auswählen");
      checkbox.onchange = () => {
        drawPlan();
        counts();
      };
      tick.append(checkbox);
      const thumb = element("img");
      thumb.src = scene.thumb || scene.image;
      thumb.alt = "";
      thumb.loading = "lazy";
      const body = element("div", null, "ai-item-body");
      const title = element("p", null, "ai-item-title");
      title.append(
        element("strong", number),
        element("span", scene.name, "ai-item-from"),
        element("span", "→"),
        element("strong", item.name, "ai-item-to"),
        roomTag(project, item),
      );
      const where = element("p", positionText(project, item, number), "ai-item-line");
      const move = element("p", null, "ai-note");
      const reason = element("p", item.reason, "ai-item-reason");
      const buttons = element("div", null, "ai-item-actions");
      const take = (mode) => () => {
        decide(entry, mode);
        after(entry);
      };
      const label = (text) => text + ": Vorschlag " + number;
      const accept = button("Übernehmen", take("all"), "btn btn-ghost");
      const nameOnly = button("Nur Name und Raum", take("name"), "btn btn-ghost");
      const reject = button("Ablehnen", take("reject"), "btn btn-ghost btn-quiet");
      accept.setAttribute("aria-label", label("Übernehmen"));
      nameOnly.setAttribute("aria-label", label("Nur Name und Raum"));
      reject.setAttribute("aria-label", label("Ablehnen"));
      buttons.append(accept, nameOnly, reject);
      body.append(title, where, move, confidenceLine(item), reason, buttons);
      card.append(tick, thumb, body);
      list.append(card);
      Object.assign(entry, { card, tick, checkbox, move, actions: buttons, buttons: [accept, nameOnly, reject], primary: accept });
      drawEntry(entry);
    }

    const grid = element("div", null, "ai-review-grid");
    grid.append(list, side);
    const closeReview = button("Schließen", leave);
    const leaveBox = element("div", null, "notice-box ai-leave");
    leaveBox.setAttribute("role", "alert");
    leaveBox.hidden = true;
    const leaveText = element("span");
    const stay = button("Weiter prüfen", () => {
      leaveBox.hidden = true;
      (review.open()[0]?.primary || closeReview).focus();
    });
    leaveBox.append(
      leaveText,
      stay,
      button("Verwerfen und schließen", () => dialog.close(), "btn btn-ghost ai-remove"),
    );
    mustAsk = () => review.open().length > 0;
    askLeave = () => {
      const open = review.open().length;
      leaveText.textContent =
        (open === 1 ? "1 Vorschlag ist" : open + " Vorschläge sind") +
        " noch offen. Schließt du jetzt, gehen die offenen Vorschläge verloren. Eine neue Auswertung " +
        (settings.provider === "local" ? "dauert erneut." : "kostet erneut.");
      leaveBox.hidden = false;
      stay.focus();
    };
    const footer = element("div", null, "dialog-actions ai-review-actions");
    const applyChosen = button("Ausgewählte übernehmen", () => {
      const chosen = review.open().filter((e) => e.checkbox.checked);
      if (!chosen.length) return reviewProblem.show("Bitte mindestens einen Vorschlag auswählen.");
      for (const entry of chosen) decide(entry, "all");
      after(chosen.at(-1));
    }, "btn btn-primary", "check");
    const planButton = button("Im Grundriss prüfen", () => {
      handedOver = true;
      mustAsk = () => false;
      dialog.close();
      onPlanReview(review);
    }, "btn btn-secondary", "map");
    footer.append(leaveBox, picked, closeReview, planButton, applyChosen);
    reviewView.replaceChildren(head, grid, reviewProblem.box, footer);
    drawPlan();
    counts();
    show(reviewView);
    entries[0]?.primary.focus();
  }

  describeTarget();
  syncRun();
  show(intro);
  if (limitText()) {
    failure.show(limitText());
    introActions.firstChild.focus();
  } else consent.focus();
}
