// Reine Logik der Besucheransicht, ohne DOM: läuft im Browser (Besucher, Editor)
// und im Server (domain.mjs prüft settings.look/font gegen dieselben Listen).

export const LOOKS = [
  {
    key: "stahl",
    name: "Stahlblau",
    tag: "Standard",
    desc: "Dunkelblaue, halbtransparente Bedienflächen. Ruhig und markennah.",
    layout: "Ecken · Smartphone mit Leiste",
  },
  {
    key: "graphit",
    name: "Graphit",
    tag: "",
    desc: "Neutrales Anthrazit ohne Farbstich. Die Fotos wirken am natürlichsten.",
    layout: "Seitenleiste · Smartphone mit Leiste",
  },
  {
    key: "hell",
    name: "Hell",
    tag: "",
    desc: "Helle Milchglas-Flächen mit dunkler Schrift. Freundlich, für helle Wohnungen.",
    layout: "Ecken · Smartphone mit Raumpille",
  },
  {
    key: "minimal",
    name: "Minimal",
    tag: "",
    desc: "Fast unsichtbare Bedienung, keine Verläufe. Beschriftungen erst bei Hover oder Fokus, auf Touch-Geräten immer.",
    layout: "Ecken · Smartphone mit Raumpille",
  },
  {
    key: "kontrast",
    name: "Hoher Kontrast",
    tag: "Barrierearm",
    desc: "Deckende Flächen, kräftige Ränder, größere Hotspot-Beschriftungen, immer sichtbar.",
    layout: "Ecken · Smartphone mit Leiste",
  },
];
export const FONTS = [
  { key: "barlow", name: "Barlow Condensed", note: "Standard · technisch, platzsparend" },
  { key: "manrope", name: "Manrope", note: "Modern, rund, gut lesbar" },
  { key: "serif", name: "Source Serif", note: "Klassisch, wertig" },
];
export const LOOK_KEYS = LOOKS.map((l) => l.key);
export const FONT_KEYS = FONTS.map((f) => f.key);
export const lookOf = (p) => (LOOK_KEYS.includes(p?.settings?.look) ? p.settings.look : LOOK_KEYS[0]);
export const fontOf = (p) => (FONT_KEYS.includes(p?.settings?.font) ? p.settings.font : FONT_KEYS[0]);

/**
 * Standorte für die Raumauswahl. Heute eine flache Gruppe ohne Namen; sobald der
 * veröffentlichte Stand rooms[] und scene.roomId trägt (Phase 4), je Raum eine
 * Gruppe mit Namen. Standorte ohne bekannten Raum landen in „Weitere Ansichten“.
 */
export function sceneGroups(project) {
  const scenes = project?.scenes || [];
  const rooms = project?.rooms || [];
  if (!rooms.length) return scenes.length ? [{ id: null, name: "", scenes }] : [];
  const groups = rooms
    .map((r) => ({ id: r.id, name: r.name, scenes: scenes.filter((s) => s.roomId === r.id) }))
    .filter((g) => g.scenes.length);
  const known = new Set(rooms.map((r) => r.id));
  const rest = scenes.filter((s) => !known.has(s.roomId));
  if (rest.length) groups.push({ id: null, name: "Weitere Ansichten", scenes: rest });
  return groups;
}
/** „Küche · Fenster“ heißt unter der Überschrift „Küche“ nur noch „Fenster“. */
export function viewName(name, room) {
  const prefix = room + " · ";
  return room && name.startsWith(prefix) ? name.slice(prefix.length) || name : name;
}
export const countLabel = (n) => (n === 1 ? "1 Ansicht" : n + " Ansichten");

/** Überschrift für einen Standort: Raum, darunter Name und „Ansicht 2 von 3“. */
export function whereIs(project, scene) {
  const room = project?.rooms?.find((r) => r.id === scene?.roomId);
  if (!room) return { title: scene?.name || project?.title || "", sub: "" };
  const views = project.scenes.filter((s) => s.roomId === room.id),
    parts = [];
  if (scene.name !== room.name) parts.push(scene.name);
  if (views.length > 1) parts.push(`Ansicht ${views.indexOf(scene) + 1} von ${views.length}`);
  return { title: room.name, sub: parts.join(" · ") };
}

/* ── Geschosse und Blickrichtung ─────────────────────────────────────────────── */

/** Geschoss eines Standorts; ohne Angabe das erste. */
export const floorIdOf = (project, scene) => scene?.floorId ?? project?.floors?.[0]?.id ?? null;
/** Versatz zwischen Panorama und Grundriss in Grad: vom Standort, sonst vom Geschoss, sonst null. */
export function offsetOf(project, scene) {
  if (scene?.calib) return scene.calib.offset;
  const id = floorIdOf(project, scene);
  return project?.floors?.find((f) => f.id === id)?.calib?.offset ?? null;
}
/**
 * Versatz aus der Kalibrierung: Blickrichtung yaw im Panorama zeigt auf das Ziel im
 * Grundriss. Winkel im Uhrzeigersinn ab rechts; aspect ist Breite durch Höhe des Grundrisses.
 */
export function calibrationOffset(from, to, aspect, yaw) {
  const bearing = (Math.atan2(to.y - from.y, (to.x - from.x) * aspect) * 180) / Math.PI;
  return ((((bearing - yaw + 180) % 360) + 360) % 360) - 180;
}
/** Blickrichtungskegel für den Grundriss; null, solange Position oder Kalibrierung fehlt. */
export function viewCone(project, scene, view) {
  const offset = offsetOf(project, scene);
  if (!scene?.plan || offset === null || !view) return null;
  return { x: scene.plan.x, y: scene.plan.y, angle: view.yaw + offset, spread: view.hfov };
}
/** Pfad des Kegels um den Ursprung, Mitte nach rechts; gedreht wird das ganze Element. */
export function conePath(spread, r) {
  const half = (Math.max(20, Math.min(60, (spread || 80) / 2)) * Math.PI) / 180,
    x = (r * Math.cos(half)).toFixed(1),
    y = (r * Math.sin(half)).toFixed(1);
  return `M0 0 L${x} -${y} A${r} ${r} 0 0 1 ${x} ${y} Z`;
}

/** Nachbar-Standort in Rundgangreihenfolge, läuft an den Enden um. */
export function neighbourScene(scenes, id, step) {
  if (!scenes.length) return null;
  const i = Math.max(0, scenes.findIndex((s) => s.id === id));
  return scenes[(i + step + scenes.length) % scenes.length];
}

/**
 * Was Besucher vom Entwurf sehen würden: dieselben Freigaben wie publicSnapshot
 * in domain.mjs, für die Vorschau im Editor (der Entwurf enthält alles).
 */
export function draftView(p) {
  const showFloorplan = !!p.settings?.showFloorplan;
  return {
    ...p,
    floors: showFloorplan ? (p.floors || []).filter((f) => f.image) : [],
    details: p.settings?.showDetails ? p.details : null,
    address: p.settings?.showAddress ? p.address : null,
    scenes: p.scenes.map((s) => ({ ...s, plan: showFloorplan ? s.plan : undefined })),
  };
}

let idCounter = 0;
/** Eindeutige Element-ID. crypto.randomUUID gibt es nur in sicheren Kontexten, nicht über http://<LAN-IP>. */
export const uid = () => "tour-id-" + ++idCounter;

/** Liegt der Punkt außerhalb des Rechtecks, also auf dem Hintergrund eines Dialogs? */
export const outsideBox = (box, x, y) =>
  x < box.left || x > box.right || y < box.top || y > box.bottom;

/**
 * Ebenen, die vor dem Einfügen einer neuen wegfallen: alle außer der obersten
 * sichtbaren. So laufen nie mehr als zwei WebGL-Kontexte, auch bei schnellem Weiterschalten.
 */
export function staleLayers(layers, isShown) {
  const visible = layers.findLast(isShown);
  return layers.filter((l) => l !== visible);
}

/* ── Sheet: Rastpunkte und Feder (Werte in px von oben, Tempo in px/s) ───────── */
export const SHEET_TOP = 56;
export const SHEET_HALF = 0.45;

/** Rastpunkte: ganz, halb, geschlossen. */
export function sheetSnaps(height, inset = 0) {
  return { full: SHEET_TOP + inset, half: Math.round(height * SHEET_HALF), closed: height };
}
/** Über den oberen Rastpunkt hinaus wird Ziehen zunehmend gebremst. */
export function rubberBand(y, min, height) {
  if (y >= min) return y;
  const over = min - y;
  return min - (over * height * 0.55) / (height + 0.55 * over);
}
/**
 * Tempo beim Loslassen aus den Zeigerpositionen [{ y, t }], t in ms. Zählt nur die
 * letzten 100 ms (bei Rucklern mindestens den letzten Schritt); wer vor dem
 * Loslassen kurz stillhält, hat kein Tempo mehr.
 */
export function releaseVelocity(history, releasedAt) {
  if (history.length < 2) return 0;
  const b = history[history.length - 1];
  if (releasedAt !== undefined && releasedAt - b.t > 120) return 0;
  let i = history.length - 2;
  while (i > 0 && b.t - history[i - 1].t <= 100) i--;
  const a = history[i];
  return b.t > a.t ? (b.y - a.y) / ((b.t - a.t) / 1000) : 0;
}
/** Wo das Sheet mit diesem Tempo ausliefe (Abbremsrate 0,998 je ms). */
export function projectedEnd(y, velocity, rate = 0.998) {
  return y + ((velocity / 1000) * rate) / (1 - rate);
}
/** Antippen ohne Ziehen: Der Griff schaltet halb/ganz, der übrige Kopf bleibt beim Ziel. */
export const tapTarget = (target, onGrip) =>
  onGrip ? (target === "full" ? "half" : "full") : target;
/** Nächster Rastpunkt zur ausgelaufenen Position, als Name. */
export function snapFor(projected, snaps) {
  return Object.keys(snaps).reduce((best, key) =>
    Math.abs(snaps[key] - projected) < Math.abs(snaps[best] - projected) ? key : best,
  );
}
/** Federparameter: kritisch gedämpft, bei viel Schwung leichtes Überschwingen. */
export function springFor(velocity) {
  const zeta = Math.abs(velocity) > 600 ? 0.82 : 1,
    stiffness = ((2 * Math.PI) / 0.32) ** 2;
  return { stiffness, damping: 2 * zeta * Math.sqrt(stiffness) };
}
/** Ein Federschritt; liefert neue Position und neues Tempo. */
export function springStep({ x, v, target, stiffness, damping, dt }) {
  const next = v + (-stiffness * (x - target) - damping * v) * dt;
  return { x: x + next * dt, v: next };
}
export const springDone = ({ x, v, target }) => Math.abs(x - target) < 0.5 && Math.abs(v) < 8;
