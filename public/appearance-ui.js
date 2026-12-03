// Dialog „Darstellung für Besucher“ (Verwaltung). Die Miniaturen nutzen dieselben
// CSS-Variablen wie die Besucheransicht (data-look/data-font, style.css Abschnitt 8).
import { helpLink } from "./help-ui.js";
import { icon } from "./icons.js";
import { FONTS, LOOKS, fontOf, lookOf, uid } from "./tour-logic.js";

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};

/** Radiogruppe mit Pfeiltasten: Nur die gewählte Karte ist im Tab-Ablauf. */
export function radioGroup(label, cls, items, onPick) {
  const group = el("div", null, cls);
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  const pick = (item, focus) => {
    for (const other of items) {
      other.button.setAttribute("aria-checked", String(other === item));
      other.button.tabIndex = other === item ? 0 : -1;
    }
    if (focus) item.button.focus();
    onPick(item.key);
  };
  items.forEach((item, i) => {
    item.button.type = "button";
    item.button.setAttribute("role", "radio");
    item.button.onclick = () => pick(item);
    item.button.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      pick(items[(i + step + items.length) % items.length], true);
    };
    group.append(item.button);
  });
  return { group, select: (key) => {
    for (const item of items) {
      item.button.setAttribute("aria-checked", String(item.key === key));
      item.button.tabIndex = item.key === key ? 0 : -1;
    }
  } };
}

function miniature(look, font, image) {
  const mini = el("span", null, "look-mini");
  mini.dataset.look = look;
  mini.dataset.font = font;
  if (image) {
    const img = el("img");
    img.src = image;
    img.alt = "";
    img.loading = "lazy";
    mini.append(img);
  }
  const hotspot = el("span", null, "look-mini-hotspot");
  hotspot.append(icon("arrow-up", 13));
  const bar = el("span", null, "look-mini-bar");
  const chip = (name, text) => {
    const c = el("span", text, "look-mini-chip");
    c.prepend(icon(name, 11));
    return c;
  };
  bar.append(chip("map", "Grundriss"), chip("layers", "Räume"), chip("plus"));
  mini.append(el("span", null, "look-mini-shade"), el("span", "Wohnbereich", "look-mini-title"), hotspot, bar);
  return mini;
}

/**
 * Öffnet den Dialog. Die Wahl landet sofort in project.settings.look und .font;
 * onChange({ look, font }) meldet sie dem Aufrufer (Speichern), onPreview()
 * schließt den Dialog und öffnet die Vorschau. Liefert das <dialog>-Element.
 */
export function appearanceDialog(project, { onChange, onPreview } = {}) {
  project.settings ||= {};
  let look = lookOf(project),
    font = fontOf(project);
  const first = project.scenes?.find((s) => s.image);
  const image = first?.thumb || first?.image;
  const dialog = el("dialog", null, "look-dialog");
  const heading = el("h2", "Darstellung für Besucher");
  heading.id = uid();
  dialog.setAttribute("aria-labelledby", heading.id);
  const lead = el(
    "p",
    "Gilt für die öffentliche Ansicht und die Vorschau. Wird erst mit dem nächsten Veröffentlichen sichtbar.",
    "dialog-lead",
  );

  const changed = () => {
    project.settings.look = look;
    project.settings.font = font;
    onChange?.({ look, font });
  };
  const lookItems = LOOKS.map((l) => {
    const button = el("button", null, "look-card");
    const text = el("span", null, "look-text"),
      name = el("span", l.name, "look-name");
    if (l.tag) name.append(el("span", l.tag, "tag tag-accent"));
    text.append(name, el("span", l.desc, "look-desc"), el("span", l.layout, "look-layout"));
    button.append(miniature(l.key, font, image), text);
    return { key: l.key, button };
  });
  const looks = radioGroup("Darstellung", "look-grid", lookItems, (key) => {
    look = key;
    changed();
  });
  const fontItems = FONTS.map((f) => {
    const button = el("button", null, "look-font");
    button.dataset.font = f.key;
    button.append(
      el("span", "Offener Wohnbereich", "look-font-sample"),
      el("span", f.name + " · " + f.note, "look-font-name"),
    );
    return { key: f.key, button };
  });
  const fonts = radioGroup("Schrift", "look-fonts", fontItems, (key) => {
    font = key;
    for (const mini of dialog.querySelectorAll(".look-mini")) mini.dataset.font = key;
    changed();
  });
  looks.select(look);
  fonts.select(font);

  const note = el("p", "Bewusst eine kleine Auswahl: Alle drei sind auf Panoramen gut lesbar und werden mit dem Rundgang ausgeliefert. Fließtexte bleiben in Roboto.", "muted");

  const actions = el("div", null, "dialog-actions");
  const previewButton = el("button", null, "btn btn-secondary");
  previewButton.type = "button";
  previewButton.append(icon("eye", 15), el("span", "In der Vorschau ansehen"));
  previewButton.onclick = () => {
    dialog.close();
    onPreview?.();
  };
  const done = el("button", "Fertig", "btn btn-primary");
  done.type = "button";
  done.onclick = () => dialog.close();
  actions.append(previewButton, done);

  dialog.append(
    heading,
    lead,
    helpLink("darstellung"),
    looks.group,
    el("p", "Schrift für Raumnamen und Bedienelemente", "look-fonts-label"),
    fonts.group,
    note,
    actions,
  );
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector('.look-card[aria-checked="true"]')?.focus();
  return dialog;
}
