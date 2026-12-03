// Besucheransicht ohne Editor-Code. /r/<id> startet sie über viewer.html
// (data-tour-start); die Editor-Vorschau importiert renderTour direkt.
// Aussehen und Anordnung liegen vollständig in style.css, Abschnitt 8: data-look
// und data-font am .tour-stage wählen die Darstellung, Media Queries das Layout.
// Elemente für Desktop und Smartphone sind beide im DOM, CSS blendet sie aus.
import { panorama } from "./pano.js";
import { icon, planCone } from "./icons.js";
import {
  countLabel,
  draftView,
  floorIdOf,
  fontOf,
  lookOf,
  neighbourScene,
  outsideBox,
  projectedEnd,
  releaseVelocity,
  rubberBand,
  sceneGroups,
  sheetSnaps,
  snapFor,
  springDone,
  springFor,
  springStep,
  staleLayers,
  tapTarget,
  uid,
  viewCone,
  viewName,
  whereIs,
} from "./tour-logic.js";

const FADE_MS = 420;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
/** Schaltfläche mit Icon und sichtbarer Beschriftung. */
function action(label, iconName, fn, cls) {
  const b = el("button", null, cls);
  b.type = "button";
  if (iconName) b.append(icon(iconName, 18));
  if (label) b.append(el("span", label));
  b.onclick = fn;
  return b;
}
/** Schaltfläche nur mit Icon; die Beschriftung trägt aria-label. */
function iconAction(label, iconName, fn, cls) {
  const b = action(null, iconName, fn, cls);
  b.setAttribute("aria-label", label);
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
  const json = await r.json();
  if (!r.ok) throw Error(json.error || "Anfrage fehlgeschlagen.");
  return json;
}
/** Bild vorladen, damit die Überblendung nicht auf eine leere Kugel trifft. */
function preload(src) {
  const img = new Image();
  img.src = src;
  return img.decode().catch(() => {});
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Baut die Besucheransicht in `mount`.
 * options: start (Standort-ID), preview (Entwurf statt veröffentlichter Stand,
 * zeigt den Hinweis und nutzt die Freigaben wie veröffentlicht), onExit (zurück
 * zum Editor), onScene(id), enquiry(werte) sendet eine Anfrage; ohne enquiry
 * bleibt das Formular sichtbar, aber ohne Absenden. mailto ersetzt das Formular
 * im Export durch einen E-Mail-Link.
 * Liefert { dispose, go, view, zoom }.
 */
export function renderTour(mount, project, options = {}) {
  const { preview = false, onExit, onScene, enquiry, mailto } = options;
  const p = preview ? draftView(project) : project;
  const scenes = p.scenes || [];
  const floors = p.floors || [];
  const hasPlan = floors.length > 0;
  const enquiriesOn = !!p.settings?.enquiriesEnabled || !!mailto;
  const hasInfo = !!(p.details || p.address || enquiriesOn);
  let current = scenes.find((s) => s.id === options.start) || scenes[0];
  let disposed = false;

  const stage = el("section", null, "tour-stage");
  stage.setAttribute("aria-label", "360-Grad-Rundgang");
  stage.dataset.look = lookOf(p);
  stage.dataset.font = fontOf(p);
  stage.dataset.plan = hasPlan ? "yes" : "no";
  // Auf niedrigen Fenstern (Querformat) verdeckt der offene Grundriss zu viel.
  stage.dataset.map = matchMedia("(max-height: 520px)").matches ? "closed" : "open";

  /* ── Panorama: je Standort eine Ebene, Wechsel als Überblendung ───────────── */
  const panoHost = el("div", null, "tour-panorama");
  const chrome = el("div", null, "tour-chrome");
  const live = el("p", null, "visually-hidden");
  live.setAttribute("role", "status");
  stage.append(panoHost, chrome, live);
  let layers = [];
  let showToken = 0;

  function dropLayer(layer) {
    const canvas = layer.host.querySelector("canvas");
    layer.engine?.dispose();
    // pano.js gibt den WebGL-Kontext nicht frei; ohne das stößt der Browser nach
    // etwa 16 Wechseln an sein Limit und meldet Fehler in der Konsole.
    (canvas?.getContext("webgl2") || canvas?.getContext("webgl"))
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    layer.host.remove();
  }
  /** Hotspots gestaltet CSS über data-type; fehlen Art und Icon noch, ergänzt sie das hier. */
  function decorateMarkers(host, scene) {
    const markers = host.querySelectorAll(".marker");
    (scene.hotspots || []).forEach((h, i) => {
      if (!markers[i] || markers[i].dataset.type) return;
      markers[i].dataset.type = h.type;
      markers[i].replaceChildren(icon(h.type === "info" ? "info" : "arrow-up", 20));
    });
  }
  function onHotspot(h) {
    if (h.type === "nav") go(h.target);
    else showInfoCard(h);
  }
  async function showPanorama(scene) {
    const token = ++showToken;
    const focusInside = panoHost.contains(document.activeElement);
    if (!scene?.image) {
      layers.splice(0).forEach(dropLayer);
      panoHost.replaceChildren(el("p", "Dieser Rundgang enthält noch keine Panoramen.", "tour-message"));
      return;
    }
    await preload(scene.image);
    if (disposed || token !== showToken) return;
    panoHost.querySelector(".tour-message")?.remove();
    const stale = staleLayers(layers, (l) => l.host.classList.contains("is-shown"));
    stale.forEach(dropLayer);
    layers = layers.filter((l) => !stale.includes(l));
    const host = el("div", null, "tour-layer");
    panoHost.append(host);
    const onView = (view) => {
      if (scene !== current) return;
      lastView = view;
      drawCones();
    };
    const layer = { host, engine: panorama(host, scene, null, onHotspot, { onView }) };
    decorateMarkers(host, scene);
    layers.push(layer);
    // Kurz warten, bis die Textur auf der Grafikkarte liegt; pano.js meldet das nicht.
    if (layers.length > 1) await wait(90);
    if (disposed || !layers.includes(layer)) return;
    host.classList.add("is-shown");
    if (focusInside) host.querySelector("canvas")?.focus({ preventScroll: true });
    if (layers.length < 2) return;
    await wait(FADE_MS);
    if (disposed || token !== showToken) return;
    layers.filter((l) => l !== layer).forEach(dropLayer);
    layers = [layer];
  }

  /* ── Überschrift und obere Aktionen ───────────────────────────────────────── */
  const shadeTop = el("div", null, "tour-shade tour-shade-top"),
    shadeBottom = el("div", null, "tour-shade tour-shade-bottom");
  const heading = el("header", null, "tour-heading"),
    roomTitle = el("h1", current?.name || p.title),
    roomSub = el("p", null, "tour-sub");
  heading.append(el("p", "360°-Rundgang · " + p.title, "tour-kicker"), roomTitle, roomSub);
  chrome.append(shadeTop, shadeBottom, heading);

  const actions = el("div", null, "tour-actions");
  if (enquiriesOn) actions.append(action("Anfrage", "message", () => openInfoDialog(true), "tour-btn"));
  if (hasInfo) actions.append(action("Objektinfo", "info", () => openInfoDialog(false), "tour-btn"));
  chrome.append(actions);

  if (preview) {
    const note = el("div", null, "tour-preview");
    note.append(icon("eye", 16), el("span", "Vorschau des Entwurfs · nicht öffentlich"));
    if (onExit) note.append(action("Zum Editor", "arrow-left", onExit, "btn btn-primary"));
    chrome.append(note);
  }

  /* ── Vollbild; ohne Vollbild-Funktion eingebettet „In neuem Tab öffnen“ ───── */
  const fullscreenButtons = [];
  function fullscreenControl(cls) {
    if (document.fullscreenEnabled) {
      const b = iconAction("Vollbild", "maximize", async () => {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await stage.requestFullscreen();
      }, cls);
      fullscreenButtons.push(b);
      return b;
    }
    if (window.top === window.self || preview) return null;
    const a = el("a", null, cls);
    a.href = plainUrl();
    a.target = "_blank";
    a.rel = "noopener";
    a.setAttribute("aria-label", "In neuem Tab öffnen");
    a.append(icon("external", 18));
    return a;
  }
  function syncFullscreen() {
    const on = !!document.fullscreenElement;
    for (const b of fullscreenButtons) {
      b.setAttribute("aria-label", on ? "Vollbild beenden" : "Vollbild");
      b.replaceChildren(icon(on ? "minimize" : "maximize", 18));
    }
  }
  const zoomIn = () => activeEngine()?.zoom(-10),
    zoomOut = () => activeEngine()?.zoom(10);
  const activeEngine = () => layers[layers.length - 1]?.engine;

  /* ── Grundriss und Raumliste (mehrfach verwendet: Ecke, Seitenleiste, Sheet) ─ */
  // Gezeigtes Geschoss: folgt dem Standort, Besucher können trotzdem weiterblättern.
  let floorId = null,
    lastView = null,
    planViews = [];
  const shownFloor = () => floors.find((f) => f.id === floorId) || floors[0];
  /** Geschoss des Standorts, wenn er in einem veröffentlichten Grundriss steht. */
  const placedFloor = (s) => (s?.plan && floors.some((f) => f.id === floorIdOf(p, s)) ? floorIdOf(p, s) : null);
  const onShownFloor = (s) => placedFloor(s) === shownFloor()?.id;
  floorId = placedFloor(current);
  function floorTabs(onChange) {
    const box = el("div", null, "tour-floors");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Geschoss");
    const tabs = floors.map((f) => {
      const b = el("button", f.short || f.name, "tour-floor");
      b.type = "button";
      b.onclick = () => setFloor(f.id);
      box.append(b);
      return { f, b };
    });
    onChange(() => {
      const here = placedFloor(current);
      for (const { f, b } of tabs) {
        const label = f.name + (f.id === here ? " · Sie sind hier" : "");
        b.title = label;
        b.setAttribute("aria-label", label);
        b.setAttribute("aria-pressed", String(f.id === shownFloor().id));
        b.classList.toggle("is-here", f.id === here);
      }
    });
    return box;
  }
  function planView() {
    const box = el("div", null, "tour-plan-box"),
      wrap = el("div", null, "tour-plan"),
      img = el("img"),
      cone = planCone(38);
    let syncTabs = () => {};
    if (floors.length > 1) box.append(floorTabs((fn) => (syncTabs = fn)));
    wrap.append(img, cone.node);
    box.append(wrap);
    const view = {
      box,
      cone,
      draw() {
        const floor = shownFloor();
        img.src = floor.image;
        img.alt = floors.length > 1 ? "Grundriss " + floor.name : "Grundriss";
        syncTabs();
        for (const pin of wrap.querySelectorAll(".tour-pin")) pin.remove();
        for (const s of scenes) {
          if (!onShownFloor(s)) continue;
          const b = el("button", null, "tour-pin");
          b.type = "button";
          b.title = s.name;
          b.dataset.scene = s.id;
          b.setAttribute("aria-label", "Wechseln zu " + s.name);
          b.style.left = s.plan.x * 100 + "%";
          b.style.top = s.plan.y * 100 + "%";
          b.onclick = () => go(s.id);
          if (s === current) b.setAttribute("aria-current", "true");
          wrap.append(b);
        }
      },
    };
    view.draw();
    // Das Sheet baut seinen Inhalt jedes Mal neu; Abgeräumtes fällt hier heraus.
    if (stage.isConnected) planViews = planViews.filter((v) => v.box.isConnected);
    planViews.push(view);
    return box;
  }
  function drawCones() {
    const cone = onShownFloor(current) ? viewCone(p, current, lastView) : null;
    for (const view of planViews) view.cone.update(cone);
  }
  function setFloor(id) {
    floorId = id;
    planViews = planViews.filter((view) => view.box.isConnected);
    for (const view of planViews) view.draw();
    drawCones();
    syncMini();
  }
  function roomList(afterPick) {
    const list = el("div", null, "tour-groups");
    for (const group of sceneGroups(p)) {
      const box = el("div", null, "tour-group");
      if (group.name) {
        const title = el("p", group.name, "tour-group-title");
        if (group.scenes.length > 1) title.append(" ", el("span", countLabel(group.scenes.length)));
        box.append(title);
      }
      const items = el("div", null, "tour-group-items");
      for (const s of group.scenes) {
        const b = el("button", null, "tour-room");
        b.type = "button";
        b.dataset.scene = s.id;
        if (s.image) {
          const img = el("img");
          img.src = s.image;
          img.alt = "";
          img.loading = "lazy";
          img.decoding = "async";
          b.append(img);
        }
        // Unter dem Raum genügt der Teil hinter seinem Namen; vorgelesen wird der ganze Name.
        const short = viewName(s.name, group.name);
        if (short !== s.name) b.setAttribute("aria-label", s.name);
        b.title = s.name;
        b.append(el("span", short));
        b.onclick = () => {
          go(s.id);
          afterPick?.();
        };
        items.append(b);
      }
      box.append(items);
      list.append(box);
    }
    return list;
  }

  /** Bei langen Listen den aktuellen Standort ins Bild holen. */
  function showCurrentRoom(host) {
    const item = host.querySelector(`.tour-room[data-scene="${CSS.escape(current?.id || "")}"]`);
    if (!item) return;
    const box = host.getBoundingClientRect(), r = item.getBoundingClientRect();
    host.scrollLeft += r.left - box.left - (box.width - r.width) / 2;
    host.scrollTop += r.top - box.top - (box.height - r.height) / 2;
  }

  /* ── Ecken-Layout: Grundriss links, Raumleiste Mitte, Zoom rechts ─────────── */
  const hereLabel = el("span", null, "tour-map-here");
  const mapOpen = action("Grundriss", "map", () => setMap(true), "tour-btn tour-map-open");
  mapOpen.setAttribute("aria-expanded", "false");
  const mapCollapse = iconAction("Grundriss einklappen", "chevron-down", () => setMap(false), "tour-map-collapse");
  mapCollapse.setAttribute("aria-expanded", "true");
  function setMap(open) {
    stage.dataset.map = open ? "open" : "closed";
    (open ? mapCollapse : mapOpen).focus({ preventScroll: true });
  }
  if (hasPlan) {
    const map = el("section", null, "tour-map");
    map.setAttribute("aria-label", "Grundriss");
    const head = el("div", null, "tour-map-head");
    head.append(el("span", "Grundriss", "tour-map-title"), hereLabel, mapCollapse);
    const body = el("div", null, "tour-map-body");
    body.append(planView());
    map.append(head, body);
    chrome.append(map, mapOpen);
  }

  const rooms = el("nav", null, "tour-rooms");
  rooms.setAttribute("aria-label", "Räume und Ansichten");
  rooms.hidden = true;
  rooms.append(roomList());
  const roomsChevron = el("span", null, "tour-chevron");
  const roomsToggle = action("Räume und Ansichten", "layers", () => setRooms(rooms.hidden), "tour-btn tour-rooms-toggle");
  roomsToggle.append(roomsChevron);
  function setRooms(open) {
    rooms.hidden = !open;
    roomsToggle.setAttribute("aria-expanded", String(open));
    roomsChevron.replaceChildren(icon(open ? "chevron-down" : "chevron-up", 16));
    if (open) showCurrentRoom(rooms);
  }
  setRooms(false);
  chrome.append(rooms, roomsToggle);

  const zoom = el("div", null, "tour-zoom");
  zoom.setAttribute("role", "group");
  zoom.setAttribute("aria-label", "Zoom");
  zoom.append(iconAction("Verkleinern", "minus", zoomOut), iconAction("Vergrößern", "plus", zoomIn));
  const zoomFull = fullscreenControl("tour-zoom-full");
  if (zoomFull) zoom.append(zoomFull);
  chrome.append(zoom);

  /* ── Darstellung „Graphit“: Seitenleiste mit Schublade ────────────────────── */
  const drawer = el("aside", null, "tour-drawer");
  drawer.hidden = true;
  drawer.setAttribute("aria-label", "Grundriss und Räume");
  const drawerTitle = el("h2", current?.name || p.title);
  const drawerClose = iconAction("Seitenleiste schließen", "x", () => setDrawer(null), "tour-close");
  const drawerHead = el("div", null, "tour-drawer-head");
  drawerHead.append(drawerTitle, drawerClose);
  const drawerPlan = el("div", null, "tour-drawer-plan");
  if (hasPlan) drawerPlan.append(planView(), el("p", "Punkt anklicken, um zu dieser Ansicht zu wechseln.", "tour-hint"));
  const drawerBody = el("div", null, "tour-drawer-body");
  drawerBody.append(drawerPlan, roomList());
  drawer.append(drawerHead, drawerBody);
  const railButtons = {};
  function setDrawer(kind) {
    const previous = drawer.hidden ? null : drawer.dataset.kind;
    const next = kind === previous ? null : kind;
    drawer.hidden = !next;
    drawerPlan.hidden = next !== "plan";
    if (next) {
      drawer.dataset.kind = next;
      drawerClose.focus({ preventScroll: true });
    } else if (previous) railButtons[previous]?.focus({ preventScroll: true });
    for (const [key, b] of Object.entries(railButtons)) b.setAttribute("aria-expanded", String(key === next));
  }
  const rail = el("div", null, "tour-rail");
  if (hasPlan) {
    railButtons.plan = action("Grundriss", "map", () => setDrawer("plan"), "tour-rail-btn");
    rail.append(railButtons.plan);
  }
  railButtons.rooms = action("Räume", "layers", () => setDrawer("rooms"), "tour-rail-btn");
  rail.append(railButtons.rooms);
  if (hasInfo) rail.append(action("Objekt", "info", () => openInfoDialog(false), "tour-rail-btn"));
  rail.append(el("span", null, "tour-rail-gap"));
  rail.append(iconAction("Vergrößern", "plus", zoomIn, "tour-rail-icon"), iconAction("Verkleinern", "minus", zoomOut, "tour-rail-icon"));
  const railFull = fullscreenControl("tour-rail-icon");
  if (railFull) rail.append(railFull);
  for (const b of Object.values(railButtons)) b.setAttribute("aria-expanded", "false");
  chrome.append(rail, drawer);

  /* ── Smartphone: untere Leiste oder Raumpille, Inhalte als Sheet ──────────── */
  const bar = el("div", null, "tour-bar");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Rundgang");
  if (hasPlan) bar.append(action("Grundriss", "map", () => sheet.open("plan"), "tour-bar-btn"));
  bar.append(action("Räume", "layers", () => sheet.open("rooms"), "tour-bar-btn"));
  if (hasInfo) bar.append(action("Objekt", "info", () => sheet.open("info"), "tour-bar-btn"));

  const pill = el("div", null, "tour-pill");
  const pillNav = el("div", null, "tour-pill-nav");
  const pillPosition = el("span", null, "tour-pill-pos");
  const pillRooms = el("button", null, "tour-pill-rooms");
  pillRooms.type = "button";
  pillRooms.append(el("span", "Alle Räume", "tour-pill-label"), pillPosition);
  pillRooms.onclick = () => sheet.open("rooms");
  pillNav.append(
    iconAction("Vorherige Ansicht", "arrow-left", () => go(neighbourScene(scenes, current?.id, -1)?.id), "tour-pill-step"),
    pillRooms,
    iconAction("Nächste Ansicht", "chevron-right", () => go(neighbourScene(scenes, current?.id, 1)?.id), "tour-pill-step"),
  );
  pill.append(pillNav);
  if (hasInfo) pill.append(iconAction("Objektinfo", "info", () => sheet.open("info"), "tour-pill-info"));
  chrome.append(bar, pill);

  const miniDot = el("span", null, "tour-miniplan-dot"),
    miniImage = el("img");
  function syncMini() {
    if (!hasPlan) return;
    miniImage.src = shownFloor().image;
    miniDot.hidden = !onShownFloor(current);
    if (miniDot.hidden) return;
    miniDot.style.left = current.plan.x * 100 + "%";
    miniDot.style.top = current.plan.y * 100 + "%";
  }
  if (hasPlan) {
    const mini = el("button", null, "tour-miniplan");
    mini.type = "button";
    mini.setAttribute("aria-label", "Grundriss öffnen");
    const inner = el("span");
    miniImage.alt = "";
    inner.append(miniImage, miniDot);
    mini.append(inner);
    mini.onclick = () => sheet.open("plan");
    chrome.append(mini);
  }
  const phoneFull = fullscreenControl("tour-btn tour-phone-full");
  if (phoneFull) chrome.append(phoneFull);

  const sheet = createSheet(stage, [panoHost, chrome], (kind, body, title) => {
    if (kind === "plan") {
      title.textContent = "Grundriss";
      const hint = el("p", null, "tour-hint");
      hint.append("Sie sind hier: ", el("strong", current?.name), " · Punkt antippen zum Wechseln");
      hint.dataset.here = "";
      body.append(hint, planView());
    } else if (kind === "rooms") {
      title.textContent = "Räume & Ansichten";
      body.append(roomList(() => sheet.close()));
    } else {
      title.textContent = "Objektinfo";
      body.append(objectInfo(() => sheet.expand()));
    }
    syncScene();
  });

  /* ── Objektinfo mit Anfrage ───────────────────────────────────────────────── */
  function enquiryForm() {
    const form = el("form", null, "tour-form");
    function entry(label, type, max) {
      const box = el("div", null, "field"),
        l = el("label", label),
        i = el(type === "textarea" ? "textarea" : "input", null, "input");
      i.id = uid();
      l.htmlFor = i.id;
      if (type === "textarea") i.rows = 3;
      else i.type = type;
      i.required = true;
      i.maxLength = max;
      box.append(l, i);
      form.append(box);
      return i;
    }
    const name = entry("Name", "text", 150),
      email = entry("E-Mail", "email", 254),
      message = entry("Nachricht", "textarea", 5000);
    name.autocomplete = "name";
    email.autocomplete = "email";
    // Falle für Bots (server.mjs verwirft Anfragen mit „website“): für Menschen unsichtbar.
    const trap = el("div", null, "visually-hidden"),
      trapLabel = el("label", "Website"),
      website = el("input");
    website.id = uid();
    website.name = "website";
    website.type = "text";
    website.tabIndex = -1;
    website.autocomplete = "off";
    trapLabel.htmlFor = website.id;
    trap.setAttribute("aria-hidden", "true");
    trap.append(trapLabel, website);
    form.append(trap);
    const consentLabel = el("label", null, "tour-consent"),
      consent = el("input");
    consent.type = "checkbox";
    consent.required = true;
    consentLabel.append(
      consent,
      el("span", "Ich willige ein, dass Name, E-Mail und Nachricht zur Bearbeitung meiner Anfrage beim Anbieter dieses Rundgangs gespeichert werden."),
    );
    const submit = el("button", null, "btn btn-primary");
    submit.type = "submit";
    submit.append(icon("send", 16), el("span", "Anfrage senden"));
    const result = el("p", null, "tour-form-result");
    result.setAttribute("role", "status");
    form.append(consentLabel, submit, result);
    if (!enquiry) {
      submit.disabled = true;
      result.textContent = "In der Vorschau werden keine Anfragen gesendet.";
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!enquiry) return;
      submit.disabled = true;
      result.dataset.state = "";
      try {
        await enquiry({
          name: name.value,
          email: email.value,
          message: message.value,
          consent: consent.checked,
          website: website.value,
        });
        const done = el("p", null, "tour-form-done");
        done.setAttribute("role", "status");
        done.append(icon("check", 16), el("span", "Anfrage eingegangen. Vielen Dank."));
        form.replaceWith(done);
      } catch (error) {
        result.dataset.state = "error";
        result.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    };
    return form;
  }
  function objectInfo(afterEnquiry, enquiryOpen = false) {
    const box = el("div", null, "tour-object");
    if (p.details) box.append(el("p", p.details, "tour-object-details"));
    if (p.address) {
      const address = el("p", null, "tour-object-address");
      address.append(icon("map-pin", 15), el("span", p.address));
      box.append(address);
    }
    if (!enquiriesOn) return box;
    if (mailto) {
      const link = el("a", null, "btn btn-primary tour-object-enquiry");
      link.href = mailto;
      link.append(icon("message", 18), el("span", "Interesse an dieser Immobilie? E-Mail schreiben"));
      box.append(link);
      return box;
    }
    const showForm = () => {
      const form = enquiryForm();
      open.replaceWith(form);
      form.querySelector("input")?.focus({ preventScroll: true });
      afterEnquiry?.();
    };
    const open = action("Interesse an dieser Immobilie? Anfrage senden", "message", showForm, "btn btn-primary tour-object-enquiry");
    box.append(open);
    if (enquiryOpen) queueMicrotask(showForm);
    return box;
  }
  function openInfoDialog(enquiryOpen) {
    const d = el("dialog", null, "tour-dialog");
    const title = el("h2", p.title);
    title.id = uid();
    d.setAttribute("aria-labelledby", title.id);
    const head = el("div", null, "tour-dialog-head");
    const text = el("div");
    text.append(el("p", "Objektinformationen", "tour-dialog-kicker"), title);
    head.append(text, iconAction("Schließen", "x", () => d.close(), "tour-close"));
    d.append(head, objectInfo(null, enquiryOpen));
    d.onclose = () => d.remove();
    // Nur ein Klick, der auf dem Hintergrund beginnt und endet, schließt. Der Innenrand
    // gehört auch zu e.target === d, eine dort endende Textmarkierung beginnt innen.
    const onBackdrop = (e) => e.target === d && outsideBox(d.getBoundingClientRect(), e.clientX, e.clientY);
    let pressedOutside = false;
    d.onpointerdown = (e) => {
      pressedOutside = onBackdrop(e);
    };
    d.onclick = (e) => {
      if (pressedOutside && onBackdrop(e)) d.close();
      pressedOutside = false;
    };
    stage.append(d);
    d.showModal();
  }

  /* ── Info-Hotspot als Karte ───────────────────────────────────────────────── */
  let infoCard = null;
  function closeInfoCard() {
    if (!infoCard) return;
    infoCard.remove();
    infoCard = null;
    layers[layers.length - 1]?.host.querySelector("canvas")?.focus({ preventScroll: true });
  }
  function showInfoCard(h) {
    infoCard?.remove();
    const card = el("div", null, "tour-infocard");
    const title = el("strong", h.label);
    title.id = uid();
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-labelledby", title.id);
    const head = el("div", null, "tour-infocard-head"),
      close = iconAction("Schließen", "x", closeInfoCard, "tour-infocard-close");
    head.append(icon("info", 18), title, close);
    card.append(head);
    if (h.text) card.append(el("p", h.text));
    chrome.append(card);
    infoCard = card;
    close.focus({ preventScroll: true });
  }

  /* ── Standortwechsel ──────────────────────────────────────────────────────── */
  function syncScene() {
    const where = whereIs(p, current);
    roomTitle.textContent = where.title || p.title;
    roomSub.textContent = where.sub;
    roomSub.hidden = !where.sub;
    drawerTitle.textContent = where.title || p.title;
    hereLabel.textContent = current ? "Sie sind hier: " + current.name : "";
    const position = scenes.indexOf(current) + 1;
    pillPosition.textContent = position + " / " + scenes.length;
    for (const b of stage.querySelectorAll("[data-scene]")) {
      const on = b.dataset.scene === current?.id;
      if (b.classList.contains("tour-pin")) {
        if (on) b.setAttribute("aria-current", "true");
        else b.removeAttribute("aria-current");
      } else b.setAttribute("aria-pressed", String(on));
    }
    const here = stage.querySelector("[data-here] strong");
    if (here) here.textContent = current?.name || "";
    syncMini();
    drawCones();
  }
  function go(id) {
    const next = scenes.find((s) => s.id === id);
    if (!next || next === current) return;
    current = next;
    infoCard?.remove();
    infoCard = null;
    lastView = null;
    // Der Grundriss folgt dem Standort; ohne Position bleibt das gewählte Geschoss.
    if (placedFloor(next) && placedFloor(next) !== shownFloor()?.id) setFloor(placedFloor(next));
    syncScene();
    live.textContent = "Ansicht: " + next.name;
    onScene?.(next.id);
    showPanorama(next);
  }

  /* ── Tastatur und Breitenwechsel ──────────────────────────────────────────── */
  // Am Dokument: Nach einem Klick auf Text liegt der Fokus auf body, außerhalb der Bühne.
  // Einen offenen Dialog schließt der Browser selbst, sonst nichts dazu.
  const onEscape = (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || stage.querySelector("dialog[open]")) return;
    if (sheet.isOpen()) sheet.close();
    else if (infoCard) closeInfoCard();
    else if (!drawer.hidden) setDrawer(null);
    else if (!rooms.hidden) {
      setRooms(false);
      roomsToggle.focus({ preventScroll: true });
    }
  };
  document.addEventListener("keydown", onEscape);
  const phone = matchMedia("(max-width: 759px)");
  const onWidth = () => {
    if (!phone.matches) sheet.close(true);
    setRooms(false);
    if (!drawer.hidden) setDrawer(null);
  };
  phone.addEventListener("change", onWidth);
  document.addEventListener("fullscreenchange", syncFullscreen);

  mount.replaceChildren(stage);
  syncScene();
  showPanorama(current);

  return {
    go,
    zoom: (delta) => activeEngine()?.zoom(delta),
    view: () => activeEngine()?.view(),
    dispose() {
      if (disposed) return;
      disposed = true;
      sheet.dispose();
      phone.removeEventListener("change", onWidth);
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("keydown", onEscape);
      layers.splice(0).forEach(dropLayer);
      stage.remove();
    },
  };
}

/**
 * Sheet für das Smartphone: Griff, Schließen-Button, halb/ganz. Ziehen folgt dem
 * Finger 1:1, beim Loslassen rastet es an der ausgelaufenen Position ein und
 * lässt sich mitten in der Bewegung wieder greifen. fill(art, body, title) füllt es.
 */
function createSheet(stage, background, fill) {
  const scrim = el("div", null, "tour-scrim");
  const panel = el("div", null, "tour-sheet");
  const head = el("div", null, "tour-sheet-head");
  const grip = el("button", null, "tour-sheet-grip");
  grip.type = "button";
  grip.setAttribute("aria-label", "Höhe umschalten: halb oder ganz");
  grip.append(el("span"));
  const row = el("div", null, "tour-sheet-title");
  const title = el("h2");
  title.id = uid();
  const close = iconAction("Schließen", "x", () => api.close(), "tour-close");
  row.append(title, close);
  head.append(grip, row);
  const body = el("div", null, "tour-sheet-body");
  panel.append(head, body);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", title.id);
  scrim.hidden = panel.hidden = true;
  stage.append(scrim, panel);

  let y = null,
    target = "closed", // Rastpunkt, auf dem das Sheet steht oder zu dem es unterwegs ist
    frame = 0,
    drag = null,
    opener = null;
  const height = () => stage.clientHeight;
  const snaps = () =>
    sheetSnaps(height(), parseFloat(getComputedStyle(panel).getPropertyValue("--tour-safe-top")) || 0);
  function place(value) {
    y = value;
    panel.style.transform = `translateY(${value}px)`;
    scrim.style.opacity = String(Math.max(0, Math.min(1, 1 - value / height())));
  }
  function finish(name) {
    target = panel.dataset.state = name;
    if (name === "closed") {
      y = null;
      scrim.hidden = panel.hidden = true;
      body.replaceChildren();
      for (const e of background) e.inert = false;
      opener?.focus?.({ preventScroll: true });
      opener = null;
    } else body.style.paddingBottom = `calc(${snaps()[name]}px + 24px + env(safe-area-inset-bottom))`;
  }
  function settleTo(name, velocity = 0) {
    cancelAnimationFrame(frame);
    panel.dataset.state = "moving";
    target = name;
    const goal = snaps()[name];
    if (document.visibilityState === "hidden" || reducedMotion()) {
      place(goal);
      finish(name);
      return;
    }
    const spring = springFor(velocity);
    let x = y ?? height(),
      v = velocity,
      last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      ({ x, v } = springStep({ x, v, target: goal, ...spring, dt }));
      place(x);
      if (springDone({ x, v, target: goal })) {
        place(goal);
        finish(name);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  head.onpointerdown = (e) => {
    if (e.target.closest(".tour-close")) return;
    head.setPointerCapture(e.pointerId);
    cancelAnimationFrame(frame);
    drag = {
      startY: e.clientY,
      from: y ?? height(),
      moved: false,
      onGrip: !!e.target.closest(".tour-sheet-grip"),
      history: [{ y: e.clientY, t: e.timeStamp }],
    };
  };
  head.onpointermove = (e) => {
    if (!drag) return;
    if (Math.abs(e.clientY - drag.startY) > 4) drag.moved = true;
    place(rubberBand(drag.from + e.clientY - drag.startY, snaps().full, height()));
    drag.history.push({ y: e.clientY, t: e.timeStamp });
    if (drag.history.length > 12) drag.history.shift();
  };
  head.onpointerup = head.onpointercancel = (e) => {
    if (!drag) return;
    const { moved, onGrip, history } = drag;
    drag = null;
    if (!moved) {
      settleTo(tapTarget(target, onGrip));
      return;
    }
    const velocity = releaseVelocity(history, e.timeStamp);
    settleTo(snapFor(projectedEnd(y, velocity), snaps()), velocity);
  };
  // Tastatur: Eingabe- und Leertaste lösen click aus, Pfeile wechseln die Höhe.
  grip.onclick = (e) => {
    if (e.detail === 0) settleTo(tapTarget(target, true));
  };
  grip.onkeydown = (e) => {
    if (e.key === "ArrowUp") settleTo("full");
    else if (e.key === "ArrowDown") settleTo(target === "full" ? "half" : "closed");
    else return;
    e.preventDefault();
  };
  scrim.onclick = () => api.close();
  const resize = new ResizeObserver(() => {
    if (panel.hidden || drag) return;
    cancelAnimationFrame(frame);
    place(snaps()[target]);
    finish(target);
  });
  resize.observe(stage);

  const api = {
    isOpen: () => !panel.hidden,
    open(kind) {
      const wasOpen = !panel.hidden;
      if (!wasOpen) opener = document.activeElement;
      body.replaceChildren();
      body.scrollTop = 0;
      fill(kind, body, title);
      scrim.hidden = panel.hidden = false;
      for (const e of background) e.inert = true;
      if (!wasOpen) place(height());
      settleTo(kind === "info" ? "full" : "half");
      close.focus({ preventScroll: true });
    },
    expand: () => settleTo("full"),
    close(immediately = false) {
      if (panel.hidden) return;
      if (immediately) {
        cancelAnimationFrame(frame);
        finish("closed");
      } else settleTo("closed");
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
    },
  };
  return api;
}

/** Dieselbe Adresse ohne ?embed=1: In einem neuen Tab gibt es nichts mehr anzutippen. */
function plainUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("embed");
  return url.href;
}
/** Bilder der einzelnen HTML-Datei: Die Adressen stehen in eigenen Blöcken. */
function inlineImages(project) {
  const take = (owner, key) => {
    if (owner?.[key]?.startsWith("#")) owner[key] = document.getElementById(owner[key].slice(1)).textContent;
  };
  take(project, "poster");
  for (const s of project.scenes) take(s, "image");
  for (const f of project.floors || []) take(f, "image");
  return project;
}
async function postJson(url, value) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(json.error || "Anfrage fehlgeschlagen.");
  return json;
}
/** Quelle je nach Seite: Dienst (/r/…), tour.json im Paket oder die einzelne HTML-Datei. */
async function loadTour() {
  const { tourSrc, tourInline } = document.body.dataset;
  if (tourInline) {
    const project = inlineImages(JSON.parse(document.getElementById(tourInline).textContent));
    return { project, mailto: project.enquiry?.mailto };
  }
  if (tourSrc) {
    const r = await fetch(tourSrc);
    if (!r.ok) throw Error("Die Datei " + tourSrc + " fehlt im Paket.");
    const project = await r.json();
    const { endpoint, mailto } = project.enquiry || {};
    return { project, mailto, enquiry: endpoint ? (value) => postJson(endpoint, value) : undefined };
  }
  const publicId = location.pathname.slice(BASE.length).split("/")[2] || "";
  const path = "public/" + encodeURIComponent(publicId);
  const project = await api(path);
  if (project.poster) project.poster = BASE + "/api/" + path + "/poster";
  return { project, enquiry: (value) => api(path + "/enquiries", "POST", value) };
}
const needsTap = () =>
  new URLSearchParams(location.search).get("embed") === "1" &&
  matchMedia("(hover: none) and (pointer: coarse) and (max-width: 759px)").matches;
/**
 * Eingebettet auf dem Smartphone: Erst das Vorschaubild, damit Wischen die Website scrollt.
 * Ohne Vollbild-Funktion (iPhone) öffnet der Start einen neuen Tab, im Rahmen bliebe es eng.
 */
function tapToStart(app, project, begin) {
  const box = el("section", null, "tour-poster");
  box.setAttribute("aria-label", "360-Grad-Rundgang");
  const source = project.poster || project.scenes[0]?.image;
  if (source) {
    const img = el("img");
    img.src = source;
    img.alt = "";
    box.append(img);
  }
  const framed = window.top !== window.self;
  const inNewTab = framed && !document.fullscreenEnabled;
  const go = el(inNewTab ? "a" : "button", null, "btn btn-primary tour-poster-start");
  go.append(icon("arrow-up", 18), el("span", "Rundgang starten"));
  if (inNewTab) {
    go.href = plainUrl();
    go.target = "_blank";
    go.rel = "noopener";
  } else {
    go.type = "button";
    go.onclick = () => {
      begin();
      if (document.fullscreenEnabled) document.querySelector(".tour-stage")?.requestFullscreen().catch(() => {});
    };
  }
  const text = el("div", null, "tour-poster-text");
  text.append(el("p", "360°-Rundgang", "tour-kicker"), el("h1", project.title), go);
  box.append(text);
  app.replaceChildren(box);
}
async function start() {
  const app = document.querySelector("#app");
  try {
    const { project, enquiry, mailto } = await loadTour();
    document.title = project.title + " · 360°-Rundgang";
    const begin = () => renderTour(app, project, { enquiry, mailto });
    if (needsTap()) tapToStart(app, project, begin);
    else begin();
  } catch (e) {
    const box = el("div", null, "tour-message");
    box.append(el("h1", "Rundgang nicht verfügbar"), el("p", e.message));
    app.replaceChildren(box);
  }
}
if (document.body.hasAttribute("data-tour-start")) start();
