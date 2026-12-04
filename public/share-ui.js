// Dialog „Teilen und exportieren“ (nur Verwaltung). Alle Wege verwenden den veröffentlichten
// Stand. Links zeigen auf die öffentliche Adresse aus der Konfiguration (GET /api/distribution):
// Bei getrennten Hosts ist location.origin die Verwaltung, nicht die Adresse für Besucher.
import { helpLink } from "./help-ui.js";
import { emptyUpload } from "./operation.js";
import { EMBED_STEPS, LINK_USES, NO_SITE_NOTICE, hasEmbedSites, packageNext } from "./share-guide.js";
import { icon } from "./icons.js";
import { draftChanges, slugOf } from "./project-state.js";
import { qrMatrix, qrPath, qrSize, qrSvg } from "./qr.js";
import { targetsDialog } from "./targets-ui.js";

// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
const POLL_MS = 1000;
const SVG = "http://www.w3.org/2000/svg";
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const button = (label, iconName, fn, cls = "btn btn-secondary") => {
  const b = el("button", null, cls);
  b.type = "button";
  if (iconName) b.append(icon(iconName, 16));
  if (label) b.append(el("span", label));
  b.onclick = fn;
  return b;
};
const disabled = (b) => {
  b.disabled = true;
  return b;
};
let ids = 0;
const uid = (prefix) => `${prefix}-${++ids}`;
async function api(path, method = "GET", value) {
  const r = await fetch(BASE + "/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(json.error || "Anfrage fehlgeschlagen.");
  return json;
}

let info = null;
/** Lädt die Einstellungen einmal; Fehler lassen die Adresse auf dem Stand des Browsers. */
export async function loadShareInfo(force = false) {
  if (!info || force) info = await api("distribution").catch(() => info);
  return info;
}
if (typeof document !== "undefined") loadShareInfo();
/** Öffentliche Adresse eines Rundgangs. */
export function publicLink(publicId) {
  return (info?.publicBase || location.origin + BASE) + "/r/" + publicId;
}

const EMBED_SIZES = {
  auto: {
    label: "Automatisch",
    style: "width:100%;aspect-ratio:16/9;max-height:85vh;min-height:320px;border:0",
    note: "Passt sich der Breite der Seite an (16 : 9). Auf schmalen Bildschirmen wird der Rundgang automatisch niedriger, aber nie unter 320 px; auf großen nie höher als 85 % des Fensters. Empfohlen für Inhaltsbereiche.",
  },
  window: {
    label: "Fensterhöhe",
    style: "width:100%;height:85vh;height:85dvh;min-height:320px;border:0",
    note: "Füllt 85 % der Fensterhöhe. Gut für eine eigene Rundgangseite, in langen Artikeln eher zu dominant.",
  },
  fixed: {
    label: "Fest 600 px",
    style: "width:100%;height:600px;border:0",
    note: "Immer 600 px hoch. Nur verwenden, wenn das Seitenlayout eine feste Höhe verlangt; auf Smartphones oft zu hoch.",
  },
};
const attribute = (text) => String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** Einbettungscode. Das Style-Attribut gehört auf die fremde Seite, nicht in diese Anwendung. */
export function embedCode(url, title, size = "auto", tap = true) {
  const src = url + (tap ? "?embed=1" : "");
  return `<iframe src="${attribute(src)}"\n  style="${EMBED_SIZES[size].style}"\n  allow="fullscreen; accelerometer; gyroscope" loading="lazy"\n  title="${attribute("360°-Rundgang " + title)}"></iframe>`;
}

function saveFile(name, blob) {
  const a = el("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function qrPng(matrix, name) {
  const scale = 12,
    n = qrSize(matrix),
    canvas = el("canvas");
  canvas.width = canvas.height = n * scale;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  matrix.forEach((row, y) => row.forEach((dark, x) => dark && context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale)));
  canvas.toBlob((blob) => saveFile(name, blob), "image/png");
}
/** Vorschau und Download eines QR-Codes. */
function qrBlock(url, title, note, fileName, ready = true) {
  const box = el("div", null, "share-qr");
  const text = el("div", null, "share-qr-text");
  text.append(el("strong", title), el("p", note, "muted"));
  const actions = el("div", null, "share-row");
  // Vor dem Veröffentlichen gibt es keine echte Adresse: kein Code, den jemand versehentlich druckt.
  if (!ready) {
    actions.append(...["SVG", "PNG"].map((label) => disabled(button(label, "download"))));
    text.append(actions);
    box.append(text);
    return box;
  }
  const matrix = qrMatrix(url);
  const svg = document.createElementNS(SVG, "svg"),
    path = document.createElementNS(SVG, "path"),
    n = qrSize(matrix);
  svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR-Code für " + url);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.classList.add("share-qr-code");
  path.setAttribute("d", qrPath(matrix));
  svg.append(path);
  actions.append(
    button("SVG", "download", () => saveFile(fileName + ".svg", new Blob([qrSvg(matrix)], { type: "image/svg+xml" }))),
    button("PNG", "download", () => qrPng(matrix, fileName + ".png")),
  );
  text.append(actions);
  box.append(svg, text);
  return box;
}

function field(label, control, hint) {
  const box = el("div", null, "field"),
    l = el("label", label);
  control.id ||= uid("share");
  l.htmlFor = control.id;
  box.append(l, control);
  if (hint) box.append(el("p", hint, "field-hint"));
  return box;
}
function radioSegments(label, name, options, value, onPick) {
  const group = el("div", null, "seg");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  for (const [key, text] of options) {
    const option = el("label", null, "seg-option"),
      input = el("input", null, "visually-hidden");
    input.type = "radio";
    input.name = name;
    input.value = key;
    input.checked = key === value;
    input.onchange = () => onPick(key);
    option.append(input, el("span", text));
    group.append(option);
  }
  return group;
}
function checkbox(label, checked, onChange, hint) {
  const row = el("label", null, "check share-check"),
    input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  const text = el("span", label);
  if (hint) text.append(el("small", hint));
  row.append(input, text);
  return row;
}

async function copyText(text, status, done) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = done;
  } catch {
    status.textContent = "Kopieren ging nicht. Bitte den Text von Hand markieren.";
  }
}

/* ── Reiter „Link und Einbetten“ ─────────────────────────────────────────── */
function embedDomains() {
  const box = el("details", null, "share-details");
  box.append(el("summary", "Erlaubte Einbettungs-Domains"));
  const list = el("textarea", null, "share-domains");
  list.rows = 3;
  list.spellcheck = false;
  list.value = info?.embed.allowedOrigins.join("\n") || "";
  list.placeholder = "https://www.ihre-domain.de";
  const error = el("p", null, "dialog-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const status = el("p", null, "muted");
  status.setAttribute("role", "status");
  const save = button("Domains speichern", "check", async () => {
    error.hidden = true;
    save.disabled = true;
    try {
      const result = await api("settings/embed", "PUT", { allowedOrigins: list.value.split(/\s+/).filter(Boolean) });
      list.value = result.allowedOrigins.join("\n");
      await loadShareInfo(true);
      status.textContent = "Gespeichert. Gilt sofort für alle Rundgänge.";
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
  box.append(field("Eine Adresse je Zeile, ohne Pfad", list, "Gilt für alle Rundgänge. Nur diese Websites dürfen den Rundgang im Rahmen zeigen und Anfragen aus exportierten Paketen senden."));
  if (info?.embed.fixedOrigins.length) box.append(el("p", "Zusätzlich aus der Server-Konfiguration: " + info.embed.fixedOrigins.join(", "), "muted"));
  box.append(save, error, status);
  return box;
}
function linkTab(project) {
  const box = el("div", null, "share-tab");
  const ready = !!project.published;
  if (!ready) box.append(notPublished());
  const url = publicLink(ready ? project.publicId : "beispiel");
  const status = el("p", null, "share-status");
  status.setAttribute("role", "status");
  const link = el("input", null, "input");
  link.readOnly = true;
  link.value = url;
  const row = el("div", null, "share-row share-row--fill");
  const copyLink = button("Kopieren", "copy", () => copyText(url, status, "Link kopiert."));
  copyLink.disabled = !ready;
  row.append(link, copyLink);
  const uses = el("ul", null, "share-uses");
  for (const [title, text] of LINK_USES) {
    const item = el("li");
    item.append(el("strong", title), el("span", text, "muted"));
    uses.append(item);
  }
  box.append(uses);
  const linkField = field(ready ? "Öffentlicher Link" : "Öffentlicher Link (Beispiel)", row, "Live über diesen Dienst. Nach „Veröffentlichung zurücknehmen“ ist der Link sofort gesperrt.");
  linkField.querySelector("label").htmlFor = link.id = uid("share");
  box.append(linkField);
  if (info && !info.configured && info.separatePorts)
    box.append(notice("PUBLIC_ORIGIN ist nicht gesetzt. Dieser Link ist eine Vermutung aus dem Port. Bitte die öffentliche Adresse in der Konfiguration eintragen."));

  let size = "auto",
    tap = true;
  const code = el("pre", null, "share-code");
  code.tabIndex = 0;
  code.setAttribute("aria-label", "Einbettungscode");
  const sizeNote = el("p", null, "field-hint");
  const draw = () => {
    code.textContent = embedCode(url, project.published?.title ?? project.title, size, tap);
    sizeNote.textContent = EMBED_SIZES[size].note;
  };
  draw();
  const embed = el("div", null, "field");
  const heading = el("div", null, "share-heading");
  heading.append(el("strong", "Einbettungscode für Website, WordPress oder Exposé-Seite"), helpLink("teilen-einbetten"));
  const controls = el("div", null, "share-row share-row--between");
  const sizeBox = el("div", null, "share-row");
  sizeBox.append(
    el("span", "Größe", "field-label"),
    radioSegments("Größe", uid("size"), Object.entries(EMBED_SIZES).map(([k, v]) => [k, v.label]), size, (key) => {
      size = key;
      draw();
    }),
  );
  const copyCode = button("Code kopieren", "code", () => copyText(code.textContent, status, "Einbettungscode kopiert."));
  copyCode.disabled = !ready;
  controls.append(sizeBox, copyCode);
  const stepList = el("ol", null, "share-steps");
  for (const text of EMBED_STEPS) stepList.append(el("li", text));
  embed.append(
    heading,
    stepList,
    ...(hasEmbedSites(info) ? [] : [notice(NO_SITE_NOTICE)]),
    code,
    controls,
    sizeNote,
    checkbox("Auf Smartphones erst nach Tippen starten", tap, (value) => {
      tap = value;
      draw();
    }, "Zeigt ein Vorschaubild mit „Rundgang starten“. So bleibt die Website mit dem Finger scrollbar, statt dass jede Wischbewegung das Panorama dreht."),
  );
  box.append(embed, embedDomains(), qrBlock(url, "QR-Code", "Für Exposé, Aushang oder Besichtigungstermin.", "qr-" + slugOf(project.title), ready), status);
  return box;
}
function notice(text) {
  const box = el("div", null, "notice-box");
  box.append(icon("alert", 16), el("span", text));
  return box;
}
const notPublished = () => notice("Noch nicht veröffentlicht – Link, Paket und Upload sind erst danach verfügbar. Unten sehen Sie, was Sie dann erwartet.");

/* ── Reiter „Paket herunterladen“ ────────────────────────────────────────── */
const PACKAGES = {
  zip: ["package", "Statische Website (ZIP)", "Zum Einspielen auf jeden Webserver oder Webspace. Empfohlen."],
  html: ["download", "Einzelne HTML-Datei", "Alle Bilder eingebettet. Für Offline-Präsentation, Archiv oder USB-Stick, nicht für Websites."],
};
function packageTab(project, { changed, flush }) {
  const box = el("div", null, "share-tab");
  const ready = !!project.published;
  if (!ready) box.append(notPublished());
  let type = "zip";
  const settings = () => (project.export ??= { enquiry: "off" });
  const cards = el("div", null, "share-cards");
  cards.setAttribute("role", "radiogroup");
  cards.setAttribute("aria-label", "Paketart");
  const cardName = uid("pkg");
  for (const [key, [iconName, title, text]] of Object.entries(PACKAGES)) {
    const card = el("label", null, "share-card"),
      input = el("input", null, "visually-hidden"),
      head = el("span", null, "share-card-title");
    input.type = "radio";
    input.name = cardName;
    input.checked = key === type;
    input.onchange = () => {
      type = key;
      sync();
    };
    head.append(icon(iconName, 16), title);
    card.append(input, head, el("span", text, "muted"));
    cards.append(card);
  }
  const enabled = !!(project.published ?? project).settings?.enquiriesEnabled;
  const select = el("select");
  const canService = !!info?.configured;
  for (const [value, label] of [
    ["service", "An diesen Dienst senden (Dienst muss öffentlich erreichbar sein)"],
    ["mail", "E-Mail-Link statt Formular"],
    ["off", "Ausblenden"],
  ]) {
    const option = el("option", label);
    option.value = value;
    option.disabled = value === "service" && !canService;
    select.append(option);
  }
  select.value = settings().enquiry === "service" && !canService ? "off" : settings().enquiry || "off";
  select.disabled = !enabled;
  const mail = el("input");
  mail.type = "email";
  mail.maxLength = 254;
  mail.autocomplete = "off";
  mail.placeholder = "anfragen@ihre-domain.de";
  mail.value = settings().mail || "";
  const mailField = field("E-Mail-Adresse für Anfragen", mail, "Steht im Paket und ist damit öffentlich.");
  const hint = el("p", null, "field-hint");
  const error = el("p", null, "dialog-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  function sync() {
    drawNext();
    mailField.hidden = select.value !== "mail" || !enabled;
    download.lastChild.textContent = type === "zip" ? "ZIP herunterladen" : "HTML-Datei herunterladen";
    hint.textContent = !enabled
      ? `${ready ? "Im veröffentlichten Stand" : "Im Entwurf"} ist das Anfrageformular aus. Das Paket enthält deshalb keins.`
      : type === "html" && select.value === "service"
        ? "Eine einzelne Datei kann nicht an den Dienst senden: Das Formular fehlt in dieser Fassung."
        : !canService
          ? "Senden an den Dienst braucht PUBLIC_ORIGIN in der Konfiguration."
          : "Ein statischer Webserver kann keine Anfragen speichern. Die Website, auf der das Paket liegt, muss als erlaubte Domain eingetragen sein.";
  }
  select.onchange = () => {
    settings().enquiry = select.value;
    changed();
    sync();
  };
  mail.onchange = () => {
    settings().mail = mail.value.trim();
    changed();
  };
  const download = button("ZIP herunterladen", "download", async () => {
    error.hidden = true;
    if (select.value === "mail" && !mail.checkValidity()) {
      error.textContent = "Bitte eine gültige E-Mail-Adresse angeben.";
      error.hidden = false;
      return;
    }
    download.disabled = true;
    try {
      await flush();
      const a = el("a");
      a.href = `${BASE}/api/projects/${encodeURIComponent(project.id)}/export?type=${type}`;
      a.download = "";
      a.click();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      download.disabled = false;
    }
  }, "btn btn-primary");
  download.disabled = !ready;
  const footer = el("div", null, "share-row share-row--end");
  footer.append(download);
  const guides = el("div", null, "share-row");
  guides.append(el("strong", "Anleitung: Paket einspielen"), helpLink("paket-nginx", { label: "nginx (eigener Server)" }), helpLink("paket-webhosting", { label: "Webhosting / Apache (FTP)" }), helpLink("webserver-von-null", { label: "Noch keinen Webserver?" }));
  const next = el("div", null, "share-next");
  const drawNext = () => {
    const { title, steps, note } = packageNext(type, info?.operation);
    const list = el("ol", null, "share-steps");
    for (const text of steps) list.append(el("li", text));
    next.replaceChildren(el("strong", title), list);
    if (note) next.append(el("p", note, "muted"));
  };
  drawNext();
  box.append(
    el("p", "Ein Paket ist Ihre Rundgang-Website als Dateien zum Mitnehmen. Sie legen sie selbst auf einen Webserver oder geben sie offline weiter. Wer nur einen Link braucht, nimmt „Link und Einbetten“.", "muted"),
    cards,
    field("Anfrageformular im Export", select),
    mailField,
    hint,
    notice("Eine heruntergeladene Kopie lässt sich nicht zentral zurücknehmen und aktualisiert sich nicht. Bei Änderungen neu exportieren und die alten Dateien ersetzen."),
    error,
    footer,
    next,
    guides,
  );
  sync();
  return box;
}

/* ── Reiter „Auf Webserver hochladen“ ────────────────────────────────────── */
const when = (iso) => (iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "");
function uploadStatus(job, lastUpload) {
  const removing = job?.kind === "remove";
  if (job?.status === "queued") return ["loader", removing ? "Löschen ist eingeplant …" : "Upload ist eingeplant …"];
  if (job?.status === "running") {
    const percent = job.total ? Math.round((job.done / job.total) * 100) : 0;
    return ["loader", (job.kind === "remove" ? "Wird vom Webserver gelöscht … " : "Wird hochgeladen … ") + percent + " %"];
  }
  if (job?.status === "error")
    return ["alert", (removing ? "Löschen fehlgeschlagen, Dateien liegen noch auf dem Webserver: " : "Fehlgeschlagen: ") + (job.error || "unbekannter Fehler")];
  if (job?.status === "aborted")
    return ["alert", removing ? "Löschen abgebrochen. Dateien liegen noch auf dem Webserver." : "Abgebrochen. Ein Teil der Dateien kann auf dem Webserver liegen."];
  if (lastUpload?.status === "removed") return ["cloud-off", "Vom Webserver gelöscht · " + when(lastUpload.at)];
  if (lastUpload?.status === "done") return ["cloud-check", `Zuletzt hochgeladen: ${when(lastUpload.at)} · ${lastUpload.files} Dateien`];
  return ["cloud-off", "Noch nicht hochgeladen"];
}
function uploadTab(project, { changed, flush, signal, onTargets }) {
  const box = el("div", null, "share-tab");
  box.append(el("p", "Wird geladen …", "muted"));
  const distribution = () => (project.distribution ??= { autoUpdate: true, removeOnUnpublish: false });
  (async () => {
    let targets;
    try {
      targets = await api("targets");
      await loadShareInfo();
    } catch (e) {
      box.replaceChildren(notice(e.message));
      return;
    }
    if (signal.aborted) return;
    box.replaceChildren();
    if (!project.published) box.append(notPublished());
    const usable = targets.filter((t) => t.lastCheck?.ok);
    if (!usable.length) {
      const empty = el("div", null, "share-empty");
      const copy = emptyUpload(info, targets.length > 0);
      const actions = el("div", null, "share-row");
      actions.append(button(copy.optional ? "Eigenen Webserver einrichten" : "Ziel einrichten", "plus", onTargets, copy.optional ? "btn btn-secondary" : "btn btn-primary"), helpLink("webserver-von-null", { label: "Noch keinen Webserver? Schritt für Schritt" }));
      empty.append(el("strong", copy.title), el("p", copy.text, "muted"));
      if (copy.steps.length) {
        const steps = el("ol", null, "share-steps");
        for (const text of copy.steps) steps.append(el("li", text));
        empty.append(steps);
      }
      empty.append(actions);
      box.append(empty);
      return;
    }
    // Nur Ansehen wählt nichts aus: Mit einem Ziel im Entwurf liefe das nächste Veröffentlichen als Upload.
    const d = distribution();
    let targetId = usable.some((t) => t.id === d.targetId) ? d.targetId : usable[0].id,
      folder = d.slug || slugOf(project.title);
    const store = () => {
      d.targetId = targetId;
      d.slug = folder;
      changed();
    };
    const select = el("select");
    for (const t of usable) {
      const option = el("option", `${t.name} · ${t.type}`);
      option.value = t.id;
      select.append(option);
    }
    select.value = targetId;
    const slug = el("input");
    slug.value = folder;
    slug.maxLength = 80;
    slug.spellcheck = false;
    const address = el("a", null, "share-address");
    address.target = "_blank";
    address.rel = "noopener noreferrer";
    const qr = el("div");
    const urlNow = () => `${usable.find((t) => t.id === targetId)?.publicUrl}/${folder}/`;
    const drawAddress = () => {
      const url = urlNow();
      address.href = address.textContent = url;
      qr.replaceChildren(qrBlock(url, "QR-Code für diese Webserver-Adresse", "Führt zur Kopie auf dem Webserver. Erst nach dem Hochladen sinnvoll.", "qr-webserver-" + folder));
    };
    drawAddress();
    select.onchange = () => {
      targetId = select.value;
      store();
      drawAddress();
    };
    slug.onchange = () => {
      slug.value = folder = slugOf(slug.value);
      store();
      drawAddress();
    };
    const fields = el("div", null, "share-grid");
    fields.append(field("Ziel", select), field("Unterordner für diesen Rundgang", slug));
    const line = el("p", "Adresse nach dem Hochladen: ", "share-line");
    const copied = el("span", null, "muted");
    copied.setAttribute("role", "status");
    line.append(address, " ", button("Adresse kopieren", "copy", () => copyText(urlNow(), copied, "Kopiert."), "btn btn-ghost btn-small"), copied);
    const options = el("div", null, "share-options");
    options.append(
      checkbox("Bei jedem Veröffentlichen automatisch aktualisieren", d.autoUpdate !== false, (v) => {
        d.autoUpdate = v;
        store();
      }),
      checkbox("Beim Zurücknehmen vorschlagen, auch vom Webserver zu löschen", d.removeOnUnpublish === true, (v) => {
        d.removeOnUnpublish = v;
        store();
      }, "Der Dialog zum Zurücknehmen fragt jedes Mal. Ohne Haken dort bleibt die Kopie online."),
    );
    const statusIcon = el("span"),
      statusText = el("span", null, "share-job-text");
    const statusLine = el("div", null, "share-job-line");
    statusLine.setAttribute("role", "status");
    let force = false,
      adopt = false;
    const uploadUrl = `projects/${encodeURIComponent(project.id)}/upload`;
    const stop = button("Abbrechen", "x", async () => {
      await api(uploadUrl + "/cancel", "POST", {}).catch(() => {});
      poll();
    });
    stop.hidden = true;
    const removeCopy = button("Vom Webserver löschen", "trash", async () => {
      error.hidden = true;
      try {
        const { job } = await api(uploadUrl + "/remove", "POST", {});
        draw(job);
        poll();
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      }
    }, "btn btn-ghost btn-danger-text");
    removeCopy.hidden = true;
    const adoptBox = checkbox("Vorhandenen Ordner überschreiben", false, (v) => (adopt = v), "Gleichnamige Dateien in diesem Ordner werden ersetzt. Das lässt sich nicht rückgängig machen.");
    adoptBox.hidden = true;
    const start = button("Jetzt hochladen", "upload", async () => {
      error.hidden = true;
      start.disabled = true;
      try {
        store();
        await flush();
        const { job } = await api(uploadUrl, "POST", { force, adopt });
        draw(job);
        poll();
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
        start.disabled = false;
      }
    }, "btn btn-primary");
    statusLine.append(statusIcon, statusText, stop, removeCopy, start);
    const bar = el("progress", null, "share-progress");
    bar.max = 100;
    bar.hidden = true;
    bar.setAttribute("aria-label", "Fortschritt des Uploads");
    const logBox = el("div", null, "share-log");
    logBox.setAttribute("role", "log");
    logBox.tabIndex = 0;
    logBox.setAttribute("aria-label", "Protokoll des Uploads");
    logBox.hidden = true;
    const error = el("p", null, "dialog-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const panel = el("div", null, "share-job");
    panel.append(statusLine, bar, logBox, error, adoptBox, checkbox("Alle Dateien neu übertragen", false, (v) => (force = v), "Nur nötig, wenn auf dem Webserver Dateien von Hand gelöscht wurden."));
    function draw(job, lastUpload = project.distribution?.lastUpload, copy = null) {
      const busy = job?.status === "queued" || job?.status === "running";
      stop.hidden = !busy;
      adoptBox.hidden = job?.blocked !== "folder-exists";
      // Liegt noch etwas am Ziel, aber nichts ist mehr öffentlich, oder das Löschen scheiterte: erneut versuchen.
      removeCopy.hidden = busy || !copy?.reachable || !(!project.published || (job?.kind === "remove" && job.status !== "done"));
      const [name, text] = uploadStatus(job, lastUpload);
      statusIcon.replaceChildren(icon(name, 16));
      statusText.textContent = text;
      start.disabled = busy || !project.published;
      bar.hidden = !busy;
      if (busy) bar.value = job.total ? (job.done / job.total) * 100 : 0;
      logBox.hidden = !job?.log?.length;
      if (job?.log) {
        const follow = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 4;
        logBox.replaceChildren(...job.log.slice(-200).map((entry) => el("div", entry.text)));
        if (follow) logBox.scrollTop = logBox.scrollHeight;
      }
      return busy;
    }
    let timer = 0;
    async function poll() {
      clearTimeout(timer);
      if (signal.aborted) return;
      try {
        const { job, lastUpload, copy } = await api(uploadUrl);
        if (signal.aborted) return;
        if (project.distribution) project.distribution.lastUpload = lastUpload;
        if (draw(job, lastUpload, copy)) timer = setTimeout(poll, POLL_MS);
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      }
    }
    signal.addEventListener("abort", () => clearTimeout(timer));
    draw(null);
    poll();
    const more = el("p", "Es werden nur geänderte Dateien übertragen. Zugangsdaten verwalten Sie zentral unter ", "muted");
    const manage = button("Veröffentlichungsziele", null, onTargets, "btn btn-ghost btn-small");
    more.append(manage);
    box.append(fields, line, options, panel, qr, more);
  })();
  return box;
}

/** options: changed() speichert den Entwurf, flush() wartet darauf, tab wählt den Reiter. */
export async function shareDialog(project, { changed, flush, tab = "link" }) {
  await loadShareInfo(true);
  const dialog = el("dialog", null, "dialog-share"),
    title = el("h2", "Teilen und exportieren"),
    head = el("div", null, "share-head");
  title.id = uid("share-title");
  dialog.setAttribute("aria-labelledby", title.id);
  head.append(icon("send", 18), title, button(null, "x", () => dialog.close(), "btn btn-ghost btn-icon"));
  head.lastChild.setAttribute("aria-label", "Schließen");
  const intro = el("p", "Alle Wege verwenden den veröffentlichten Stand, nicht den Entwurf.", "muted");
  if (project.published) {
    const count = draftChanges(project).length;
    if (count) intro.append(` Der Entwurf hat ${count === 1 ? "eine Änderung" : count + " Änderungen"}, die hier noch fehlen.`);
  }
  const tabs = [
    ["link", "link", "Link und Einbetten"],
    ["package", "package", "Paket herunterladen"],
    ["upload", "server", "Auf Webserver hochladen"],
  ];
  const list = el("div", null, "tabs share-tabs");
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "Wege");
  const panel = el("div", null, "share-panel");
  panel.setAttribute("role", "tabpanel");
  panel.tabIndex = -1;
  let controller = new AbortController();
  const buttons = tabs.map(([key, iconName, label], i) => {
    const b = el("button", null, "tab");
    b.type = "button";
    b.id = uid("share-tab");
    b.setAttribute("role", "tab");
    b.append(icon(iconName, 16), el("span", label));
    b.onclick = () => show(key);
    b.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = (i + step + tabs.length) % tabs.length;
      show(tabs[next][0]);
      buttons[next].focus();
    };
    list.append(b);
    return b;
  });
  async function openTargets() {
    await targetsDialog();
    show("upload");
  }
  function show(key) {
    controller.abort();
    controller = new AbortController();
    tabs.forEach(([k], i) => {
      buttons[i].setAttribute("aria-selected", String(k === key));
      buttons[i].tabIndex = k === key ? 0 : -1;
      if (k === key) panel.setAttribute("aria-labelledby", buttons[i].id);
    });
    const context = { changed, flush, signal: controller.signal, onTargets: openTargets };
    panel.replaceChildren(key === "link" ? linkTab(project) : key === "package" ? packageTab(project, context) : uploadTab(project, context));
  }
  dialog.append(head, intro, list, panel);
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
  };
  document.body.append(dialog);
  show(tab);
  dialog.showModal();
}

/** Abschnitt „Ziele“ im Veröffentlichen-Dialog. value() ist die Wahl für diesen Lauf. */
export async function publishTargets(project, { onEdit }) {
  const targets = await api("targets").catch(() => []);
  const target = targets.find((t) => t.id === project.distribution?.targetId);
  const box = el("div", null, "dialog-section share-targets");
  box.append(el("p", "Ziele", "kicker"));
  const service = el("div", null, "share-target-row");
  service.append(icon("globe", 15), el("span", "Link über diesen Dienst"), el("span", "immer", "muted"));
  box.append(service);
  let upload;
  if (target) {
    upload = target.lastCheck?.ok && project.distribution?.autoUpdate !== false;
    const row = el("label", null, "check share-check"),
      input = el("input");
    input.type = "checkbox";
    input.checked = upload;
    input.disabled = !target.lastCheck?.ok;
    input.onchange = () => (upload = input.checked);
    const text = el("span", `${target.name} · ${target.publicUrl}/${project.distribution.slug || slugOf(project.title)}/`);
    row.append(input, text);
    box.append(row);
  }
  box.append(button("Ziele und Export bearbeiten", null, onEdit, "btn btn-ghost btn-small"));
  return { node: box, value: () => upload };
}
/** Sichtbare Wahl für die Kopie am Ziel. Ohne Haken bleibt sie; Wiederherstellen bringt Gelöschtes nicht zurück. */
export function targetCopyChoice(copy, preselected) {
  let remove = preselected;
  const hint = [copy.url, "Ohne Haken bleibt die Kopie online. Gelöschte Dateien kommen beim Wiederherstellen nicht zurück, dafür neu hochladen."].filter(Boolean).join(" · ");
  const node = checkbox("Auch vom Webserver löschen", remove, (v) => (remove = v), hint);
  return { node, value: () => remove };
}
/** Auswahl im Rücknahme-Dialog; ohne Kopie auf einem Webserver gibt es nichts zu fragen. */
export async function unpublishTarget(project) {
  const { copy } = await api(`projects/${encodeURIComponent(project.id)}/upload`).catch(() => ({}));
  return copy ? targetCopyChoice(copy, project.distribution?.removeOnUnpublish === true) : null;
}
/** Sagt, was wirklich gilt: Der Link des Dienstes ist gesperrt, eine Kopie am Ziel kann bleiben. */
export function unpublishNotice(result, copy) {
  const start = "Veröffentlichung zurückgenommen. Der Link über diesen Dienst ist gesperrt.";
  if (result.job) return start + " Die Kopie auf dem Webserver wird gelöscht. Ob das geklappt hat, steht unter „Teilen und exportieren“.";
  return copy ? start + " Die Kopie auf dem Webserver bleibt online." : start;
}
