import { floorIdOf } from "./tour-logic.js";
export const MAX_ROOMS = 100;
export const MAX_FLOORS = 20;
/** Keep a camera heading in the editor's canonical range after any number of turns. */
export function normalizeYaw(value) {
  return ((((value + 180) % 360) + 360) % 360) - 180;
}
/** Only editable draft fields cross the save boundary; snapshots/inbox stay on the server. */
export function draftPayload(project) {
  const {
    title,
    objectId,
    unitId,
    address,
    details,
    settings,
    scenes,
    floors,
    rooms,
    distribution,
    export: exportSettings,
  } = project;
  return {
    title,
    objectId,
    unitId,
    address,
    details,
    settings,
    scenes,
    floors,
    rooms,
    distribution,
    export: exportSettings,
  };
}

const UMLAUTS = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
/** Ordnername aus einem Titel: Kleinbuchstaben, Ziffern und Bindestriche. */
export function slugOf(text) {
  const slug = String(text || "")
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUTS[c])
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
  return slug || "rundgang";
}

/* ── Veröffentlichungsstand ───────────────────────────────────────────────────
   Reine Funktionen: Der Editor vergleicht den Entwurf mit project.published, ohne
   den Server zu fragen. publicSnapshot in domain.mjs ist publicView plus Kopie. */

/** Öffentlicher Stand des Entwurfs, ohne Bilder zu kopieren. */
export function publicView(p) {
  const showFloorplan = !!p.settings?.showFloorplan;
  // Räume ohne Standort sehen Besucher nicht, sie zählen deshalb auch nicht als Änderung.
  const used = new Set(p.scenes.map((s) => s.roomId));
  const rooms = (p.rooms || []).filter((r) => used.has(r.id)).map((r) => ({ id: r.id, name: r.name }));
  return {
    title: p.title,
    scenes: p.scenes.map((s) => ({
      id: s.id,
      name: s.name,
      image: s.image,
      yaw: s.yaw,
      pitch: s.pitch,
      plan: showFloorplan ? s.plan : undefined,
      roomId: s.roomId,
      floorId: showFloorplan && s.plan ? s.floorId : undefined,
      calib: showFloorplan && s.plan && s.calib ? { offset: s.calib.offset } : undefined,
      hotspots: s.hotspots.map((h) => ({
        id: h.id,
        type: h.type,
        label: h.label,
        text: h.type === "info" ? h.text : undefined,
        target: h.type === "nav" ? h.target : undefined,
        yaw: h.yaw,
        pitch: h.pitch,
      })),
    })),
    settings: {
      enquiriesEnabled: !!p.settings?.enquiriesEnabled,
      showDetails: !!p.settings?.showDetails,
      showAddress: !!p.settings?.showAddress,
      showFloorplan,
      look: p.settings?.look,
      font: p.settings?.font,
    },
    rooms: rooms.length ? rooms : undefined,
    floors: showFloorplan
      ? (p.floors || [])
          .filter((f) => f.image)
          .map((f) => ({
            id: f.id,
            name: f.name,
            short: f.short,
            image: f.image,
            calib: f.calib ? { offset: f.calib.offset } : undefined,
          }))
      : [],
    details: p.settings?.showDetails ? p.details : null,
    address: p.settings?.showAddress ? p.address : null,
  };
}
const same = (a, b) => (a ?? null) === (b ?? null);
const samePlan = (a, b) => a?.x === b?.x && a?.y === b?.y;
const sameHotspot = (a, b) =>
  ["type", "label", "text", "target", "yaw", "pitch"].every((key) => same(a[key], b[key]));
const FREIGABEN = {
  showDetails: "Miete und Fläche zeigen",
  showAddress: "Adresse zeigen",
  showFloorplan: "Grundriss zeigen",
  enquiriesEnabled: "Anfrageformular aktiv",
};
/** Änderungen an der Reihenfolge einer Liste, soweit die Einträge noch da sind. */
function orderChanged(before, after) {
  const now = new Set(after.map((x) => x.id)),
    old = new Set(before.map((x) => x.id));
  return before.filter((x) => now.has(x.id)).map((x) => x.id).join() !== after.filter((x) => old.has(x.id)).map((x) => x.id).join();
}
function roomChanges(before = [], after = []) {
  const out = [],
    old = new Map(before.map((r) => [r.id, r]));
  for (const r of after) {
    const o = old.get(r.id);
    if (o && o.name !== r.name) out.push(`Raum umbenannt: ${o.name} → ${r.name}`);
  }
  if (orderChanged(before, after)) out.push("Reihenfolge der Räume geändert");
  return out;
}
function floorChanges(before = [], after) {
  const out = [],
    old = new Map(before.map((f) => [f.id, f])),
    now = new Set(after.map((f) => f.id)),
    named = (text, f) => (after.length > 1 || before.length > 1 ? `${text}: ${f.name}` : text);
  for (const f of after) {
    const o = old.get(f.id);
    if (!o) out.push(before.length ? "Geschoss hinzugefügt: " + f.name : named("Grundriss hinzugefügt", f));
    else {
      if (!same(o.image, f.image)) out.push(named("Grundriss ersetzt", f));
      if (o.name !== f.name) out.push(`Geschoss umbenannt: ${o.name} → ${f.name}`);
      else if (!same(o.short, f.short)) out.push("Kürzel geändert: " + f.name);
      if (!same(o.calib?.offset, f.calib?.offset)) out.push("Ausrichtung geändert: " + f.name);
    }
  }
  for (const o of before)
    if (!now.has(o.id)) out.push(after.length ? "Geschoss entfernt: " + o.name : named("Grundriss entfernt", o));
  if (orderChanged(before, after)) out.push("Reihenfolge der Geschosse geändert");
  return out;
}
function hotspotChanges(before = [], after, sceneName) {
  const out = [],
    old = new Map(before.map((h) => [h.id, h])),
    now = new Set(after.map((h) => h.id));
  const kind = (h) => (h.type === "info" ? "Info-Punkt" : "Übergang");
  for (const h of after) {
    const o = old.get(h.id);
    if (!o) out.push(`${kind(h)} neu in ${sceneName}: ${h.label}`);
    else if (!sameHotspot(o, h)) out.push(`${kind(h)} geändert in ${sceneName}: ${h.label}`);
  }
  for (const o of before)
    if (!now.has(o.id)) out.push(`${kind(o)} entfernt in ${sceneName}: ${o.label}`);
  const kept = before.filter((h) => now.has(h.id)).map((h) => h.id).join();
  if (kept !== after.filter((h) => old.has(h.id)).map((h) => h.id).join())
    out.push(`Reihenfolge der Hotspots geändert in ${sceneName}`);
  return out;
}
/** Lesbare Liste der Unterschiede zwischen Entwurf und veröffentlichtem Stand. */
export function draftChanges(p) {
  const pub = p?.published;
  if (!pub) return [];
  const now = publicView(p),
    out = [],
    oldScenes = pub.scenes || [],
    oldSettings = pub.settings || {};
  // Wird der Grundriss ein- oder ausgeblendet, zählt das als eine Änderung, nicht je Standort.
  const planVisibility = !!oldSettings.showFloorplan !== now.settings.showFloorplan;
  if (now.title !== pub.title) out.push("Titel geändert: " + now.title);
  const before = new Map(oldScenes.map((s) => [s.id, s])),
    after = new Set(now.scenes.map((s) => s.id));
  for (const s of now.scenes) {
    const o = before.get(s.id);
    if (!o) {
      out.push("Neue Aufnahme: " + s.name);
      continue;
    }
    if (o.name !== s.name) out.push(`Aufnahme umbenannt: ${o.name} → ${s.name}`);
    if (!same(o.image, s.image)) out.push("Panorama ersetzt: " + s.name);
    if (!same(o.yaw, s.yaw) || !same(o.pitch, s.pitch)) out.push("Startblick geändert: " + s.name);
    if (!same(o.roomId, s.roomId)) out.push("Raum geändert: " + s.name);
    if (!planVisibility) {
      if (!o.plan && s.plan) out.push("Im Grundriss platziert: " + s.name);
      else if (o.plan && !s.plan) out.push("Aus dem Grundriss entfernt: " + s.name);
      else if (o.plan && (!samePlan(o.plan, s.plan) || !same(o.floorId, s.floorId))) out.push("Position im Grundriss geändert: " + s.name);
      if (o.plan && s.plan && !same(o.calib?.offset, s.calib?.offset)) out.push("Ausrichtung geändert: " + s.name);
    }
    out.push(...hotspotChanges(o.hotspots, s.hotspots, s.name));
  }
  for (const o of oldScenes)
    if (!after.has(o.id)) out.push("Aufnahme entfernt: " + o.name);
  const kept = oldScenes.filter((s) => after.has(s.id)).map((s) => s.id).join();
  if (kept !== now.scenes.filter((s) => before.has(s.id)).map((s) => s.id).join())
    out.push("Reihenfolge der Aufnahmen geändert");
  out.push(...roomChanges(pub.rooms, now.rooms));
  if (!planVisibility) out.push(...floorChanges(pub.floors, now.floors));
  if (!!oldSettings.showDetails === now.settings.showDetails && !same(pub.details, now.details))
    out.push("Miete und Fläche geändert");
  if (!!oldSettings.showAddress === now.settings.showAddress && !same(pub.address, now.address))
    out.push("Adresse geändert");
  for (const [key, label] of Object.entries(FREIGABEN))
    if (!!oldSettings[key] !== now.settings[key])
      out.push(`Freigabe geändert: ${label} ${now.settings[key] ? "an" : "aus"}`);
  if (!same(oldSettings.look, now.settings.look) || !same(oldSettings.font, now.settings.font))
    out.push("Darstellung für Besucher geändert");
  return out;
}
/** Zustand für den Kopf des Editors: Beschriftung, Primärbutton und Änderungen. */
export function publicationState(p) {
  if (!p?.published)
    return { kind: "draft", label: "Entwurf · nicht öffentlich", action: "Veröffentlichen", changes: [] };
  const changes = draftChanges(p);
  if (!changes.length)
    return { kind: "same", label: "Öffentlich · entspricht Entwurf", action: "Veröffentlichen", changes };
  return {
    kind: "diverged",
    label: `Älterer Stand · ${changes.length} ${changes.length === 1 ? "Änderung" : "Änderungen"}`,
    action: "Änderungen veröffentlichen",
    changes,
  };
}
/** Hinweise vor dem Veröffentlichen; sie halten nicht auf. */
export function publishWarnings(p) {
  const scenes = p.scenes,
    out = [];
  const unplaced = scenes.filter((s) => !s.plan).length;
  const estimates = scenes.filter((s) => s.plan && s.planSource === "ai").length;
  const unreachable = scenes.filter(
    (s, i) =>
      i > 0 &&
      !scenes.some((o) => o.id !== s.id && o.hotspots.some((h) => h.type === "nav" && h.target === s.id)),
  ).length;
  if (p.floors?.some((f) => f.image) && unplaced)
    out.push(
      unplaced === 1
        ? "1 Standort ist nicht im Grundriss und erscheint dort nicht."
        : `${unplaced} Standorte sind nicht im Grundriss und erscheinen dort nicht.`,
    );
  if (estimates)
    out.push(
      estimates === 1
        ? "1 KI-Schätzung ist noch nicht bestätigt und würde so veröffentlicht."
        : `${estimates} KI-Schätzungen sind noch nicht bestätigt und würden so veröffentlicht.`,
    );
  if (unreachable)
    out.push(
      unreachable === 1
        ? "1 Standort hat keinen Übergang dorthin und ist nur über die Raumauswahl erreichbar."
        : `${unreachable} Standorte haben keinen Übergang dorthin und sind nur über die Raumauswahl erreichbar.`,
    );
  // Ohne Räume gibt es keine Gruppen, also auch kein „Weitere Ansichten“.
  const roomless = p.rooms?.length ? scenes.filter((s) => !p.rooms.some((r) => r.id === s.roomId)).length : 0;
  if (roomless)
    out.push(
      roomless === 1
        ? "1 Aufnahme hat keinen Raum und erscheint unter „Weitere Ansichten“."
        : `${roomless} Aufnahmen haben keinen Raum und erscheinen unter „Weitere Ansichten“.`,
    );
  return out;
}
/** Gründe, aus denen der Server das Veröffentlichen ablehnen würde. */
export function publishBlockers(p) {
  if (!p.scenes.length) return ["Es gibt noch keine Aufnahmen."];
  const missing = p.scenes.filter((s) => !s.image);
  if (!missing.length) return [];
  return [
    (missing.length === 1 ? "Ohne Panorama: " : `${missing.length} Standorte ohne Panorama: `) +
      missing.map((s) => s.name).join(", "),
  ];
}

/* ── Räume und Geschosse ──────────────────────────────────────────────────────
   Ein Raum fasst Standorte zusammen, ein Geschoss hält einen Grundriss. Löschen
   nimmt nur die Gruppe weg; die Rückgabe stellt den alten Stand wieder her. */

/** Legt einen Raum mit freiem Namen an: Neuer Raum 1, 2, … An der Obergrenze null. */
export function addRoom(p, id) {
  p.rooms ||= [];
  if (p.rooms.length >= MAX_ROOMS) return null;
  const names = new Set(p.rooms.map((r) => r.name));
  let n = p.rooms.length + 1;
  while (names.has("Neuer Raum " + n)) n++;
  const room = { id, name: "Neuer Raum " + n, source: "manual" };
  p.rooms.push(room);
  return room;
}
/** Löscht einen Raum; seine Standorte bleiben und sind danach ohne Raum. */
export function removeRoom(p, roomId) {
  const index = p.rooms.findIndex((r) => r.id === roomId),
    scenes = p.scenes.filter((s) => s.roomId === roomId);
  const [room] = p.rooms.splice(index, 1);
  for (const s of scenes) delete s.roomId;
  return { room, index, scenes: scenes.map((s) => s.id) };
}
/** Macht removeRoom rückgängig; Standorte, die inzwischen einen Raum haben, behalten ihn. */
export function restoreRoom(p, { room, index, scenes }) {
  p.rooms.splice(Math.min(index, p.rooms.length), 0, room);
  for (const s of p.scenes) if (scenes.includes(s.id) && !s.roomId) s.roomId = room.id;
}
const FLOOR_NAMES = [
  ["Erdgeschoss", "EG"],
  ["Obergeschoss", "OG"],
  ["2. Obergeschoss", "2. OG"],
  ["Dachgeschoss", "DG"],
  ["Untergeschoss", "UG"],
];
/** Legt ein Geschoss mit dem nächsten freien Namen an. An der Obergrenze null. */
export function addFloor(p, id) {
  p.floors ||= [];
  if (p.floors.length >= MAX_FLOORS) return null;
  const used = new Set(p.floors.map((f) => f.name));
  const [name, short] = FLOOR_NAMES.find(([n]) => !used.has(n)) || ["Geschoss " + (p.floors.length + 1), "G" + (p.floors.length + 1)];
  const floor = { id, name, short, image: null };
  p.floors.push(floor);
  return floor;
}
const PLACEMENT = ["plan", "planSource", "floorId", "calib", "aiAssignment"];
/** Löscht ein Geschoss; seine Standorte verlieren die Position, bleiben aber im Rundgang. */
export function removeFloor(p, floorId) {
  const index = p.floors.findIndex((f) => f.id === floorId),
    first = p.floors[0]?.id;
  const placed = p.scenes.filter((s) => s.plan && (s.floorId ?? first) === floorId);
  const scenes = placed.map((s) => ({ id: s.id, ...Object.fromEntries(PLACEMENT.map((key) => [key, s[key]])) }));
  const [floor] = p.floors.splice(index, 1);
  // Ohne Angabe gehört ein Standort zum ersten Geschoss; das darf sich hier nicht verschieben.
  if (index === 0) for (const s of p.scenes) if (s.plan && !s.floorId && !placed.includes(s)) s.floorId = first;
  for (const s of placed) for (const key of PLACEMENT) delete s[key];
  // Ohne Position kann noch ein Verweis stehen; domain.mjs lehnte den Stand sonst ab.
  for (const s of p.scenes) if (s.floorId === floorId) delete s.floorId;
  return { floor, index, scenes };
}
/** Macht removeFloor rückgängig; inzwischen neu platzierte Standorte behalten ihre Position. */
export function restoreFloor(p, { floor, index, scenes }) {
  p.floors.splice(Math.min(index, p.floors.length), 0, floor);
  for (const record of scenes) {
    const s = p.scenes.find((x) => x.id === record.id);
    if (!s || s.plan) continue;
    for (const key of PLACEMENT) if (record[key] !== undefined) s[key] = record[key];
    s.floorId = floor.id;
  }
}

/** Stellt einen Standort auf ein Geschoss. scene.calib gehört zum alten Grundriss und entfällt dann. */
export function moveToFloor(p, scene, floorId) {
  if (floorIdOf(p, scene) !== floorId) delete scene.calib;
  scene.floorId = floorId;
}
export const placementOf = (scene) => Object.fromEntries(PLACEMENT.map((key) => [key, scene[key]]));
/** Rückgängig für die Lage; gibt es das Geschoss nicht mehr, wäre der Stand ungültig: dann ohne Lage. */
export function restorePlacement(p, scene, before) {
  const gone = !!before.floorId && !p.floors.some((f) => f.id === before.floorId);
  for (const key of PLACEMENT) {
    if (before[key] !== undefined && !gone) scene[key] = before[key];
    else delete scene[key];
  }
}
/** Kann die Position eines Vorschlags noch gelten? Geschoss oder Grundriss können inzwischen fehlen. */
export const canPlace = (p, item) => item.x !== null && !!p.floors?.find((f) => f.id === item.floorId)?.image;
/** Wird ein Vorschlag keinen Raum bekommen, weil die Raumliste voll ist? */
export const roomListFull = (p, item) => !suggestedRoom(p, item) && (p.rooms?.length || 0) >= MAX_ROOMS;
/** Raum eines Vorschlags: per Kennung, sonst gleicher Name; null heißt, er wäre neu. */
export function suggestedRoom(p, item) {
  const name = item.roomName.trim().toLowerCase();
  return (
    p.rooms?.find((r) => r.id === item.roomId) ||
    p.rooms?.find((r) => r.name.trim().toLowerCase() === name) ||
    null
  );
}
function roomFor(p, item) {
  const known = suggestedRoom(p, item);
  if (known || (p.rooms?.length || 0) >= MAX_ROOMS) return known;
  const room = {
    id: "ki-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
    name: item.roomName.trim(),
    source: "ai",
  };
  (p.rooms ||= []).push(room);
  return room;
}
/**
 * Übernimmt einen KI-Vorschlag nach der Entscheidung eines Menschen, einzige Stelle.
 * mode: "all", "name" oder "reject". Liefert, was geschah: "accepted", "name", "rejected".
 * Einen Geschosswechsel gibt es sonst nur beim Setzen von Hand (movePlan); beide laufen über
 * moveToFloor, offsetOf nimmt danach die Kalibrierung des Zielgeschosses. Gilt die Position
 * nicht mehr (canPlace), bleibt es bei Name und Raum.
 */
export function applyAssignment(p, scene, item, mode, { model, createdAt }) {
  if (mode === "reject") return "rejected";
  scene.name = item.name;
  const room = roomFor(p, item);
  if (room) scene.roomId = room.id;
  if (mode === "name" || !canPlace(p, item)) return "name";
  moveToFloor(p, scene, item.floorId);
  scene.plan = { x: item.x, y: item.y };
  scene.planSource = "ai";
  scene.aiAssignment = { confidence: item.confidence, reason: item.reason, model, createdAt };
  return "accepted";
}
/** Stand vor applyAssignment, für Rückgängig. */
export const assignmentSnapshot = (p, scene) => ({
  name: scene.name,
  roomId: scene.roomId,
  placement: placementOf(scene),
  roomIds: (p.rooms || []).map((r) => r.id),
});
/** Nimmt einen Vorschlag zurück; ein dafür neu angelegter Raum geht mit, wenn ihn niemand nutzt. */
export function undoAssignment(p, scene, before) {
  scene.name = before.name;
  if (before.roomId && p.rooms?.some((r) => r.id === before.roomId)) scene.roomId = before.roomId;
  else delete scene.roomId;
  restorePlacement(p, scene, before.placement);
  p.rooms = (p.rooms || []).filter(
    (r) => r.source !== "ai" || before.roomIds.includes(r.id) || p.scenes.some((s) => s.roomId === r.id),
  );
}

/* ── Hotspots ─────────────────────────────────────────────────────────────────
   Rückweg: Hin- und Rückweg zeigen über reverseId aufeinander. reverseAuto markiert
   einen automatisch angelegten Rückweg; nur der darf von selbst wegfallen. Selbst
   gesetzte Übergänge werden nie gelöscht, sondern entkoppelt. Beide Felder gehören
   zum Entwurf und erreichen weder den öffentlichen Stand noch den Vergleich. */

/** Vorbelegung des Ziels: unverbunden vor verbunden, dann nah vor fern, dann Listenfolge. */
export function nearestTarget(p, sceneId) {
  const index = p.scenes.findIndex((s) => s.id === sceneId),
    from = p.scenes[index];
  if (!from) return null;
  const linked = new Set(from.hotspots.filter((h) => h.type === "nav").map((h) => h.target));
  const distance = (s) =>
    s.plan && from.plan ? Math.hypot(s.plan.x - from.plan.x, s.plan.y - from.plan.y) : Infinity;
  const order = (i) => (i - index + p.scenes.length) % p.scenes.length;
  const others = p.scenes
    .map((s, i) => ({ s, i, linked: linked.has(s.id), d: distance(s) }))
    .filter((o) => o.s.id !== sceneId)
    .sort((a, b) => a.linked - b.linked || (a.d === b.d ? 0 : a.d - b.d) || order(a.i) - order(b.i));
  return others[0]?.s || null;
}
/** Legt den Rückweg im Ziel an (Startblick des Ziels, markiert als automatisch) oder verknüpft einen vorhandenen. */
export function addReverse(p, sceneId, hotspotId, newId) {
  const from = p.scenes.find((s) => s.id === sceneId),
    hotspot = from?.hotspots.find((h) => h.id === hotspotId),
    target = p.scenes.find((s) => s.id === hotspot?.target);
  if (!target || hotspot.type !== "nav" || target.id === from.id) return null;
  let back = target.hotspots.find((h) => h.type === "nav" && h.target === from.id && !h.reverseId);
  if (!back) {
    back = {
      id: newId,
      type: "nav",
      label: ("Zurück zu " + from.name).slice(0, 120),
      target: from.id,
      yaw: normalizeYaw(target.yaw || 0),
      pitch: Math.max(-90, Math.min(90, target.pitch || 0)),
      reverseAuto: true,
    };
    target.hotspots.push(back);
  }
  back.reverseId = hotspot.id;
  hotspot.reverseId = back.id;
  return back;
}
const removalRecord = (scene, hotspot) => ({
  sceneId: scene.id,
  index: scene.hotspots.indexOf(hotspot),
  hotspot: structuredClone(hotspot),
});
/**
 * Löst die Verknüpfung eines Hotspots. Nur ein automatisch angelegter Rückweg fällt
 * dabei weg; selbst gesetzte Übergänge bleiben und werden bloß entkoppelt. Was als
 * Gegenstück übrig bleibt, gilt danach als eigener Übergang.
 * Liefert die Einträge für restoreHotspots: leer, wenn nichts gelöscht wurde.
 */
export function removeReverse(p, sceneId, hotspotId) {
  const from = p.scenes.find((s) => s.id === sceneId),
    hotspot = from?.hotspots.find((h) => h.id === hotspotId);
  if (!hotspot?.reverseId) return [];
  const target = p.scenes.find((s) => s.id === hotspot.target),
    partner = target?.hotspots.find((h) => h.id === hotspot.reverseId),
    removed = [];
  if (partner?.reverseAuto) {
    removed.push(removalRecord(target, partner));
    target.hotspots = target.hotspots.filter((h) => h !== partner);
  } else if (partner) delete partner.reverseId;
  delete hotspot.reverseId;
  delete hotspot.reverseAuto;
  return removed;
}
/** Löscht einen Hotspot samt automatischem Rückweg; liefert die Einträge für restoreHotspots. */
export function deleteHotspot(p, sceneId, hotspotId) {
  const from = p.scenes.find((s) => s.id === sceneId),
    hotspot = from?.hotspots.find((h) => h.id === hotspotId);
  if (!hotspot) return [];
  const own = removalRecord(from, hotspot),
    removed = removeReverse(p, sceneId, hotspotId);
  from.hotspots = from.hotspots.filter((h) => h !== hotspot);
  return [own, ...removed];
}
/**
 * Legt gelöschte Hotspots an ihre alte Stelle zurück und berührt sonst nichts.
 * Was nicht mehr passt (Standort oder Ziel weg, Kennung belegt), bleibt draußen;
 * Verknüpfungen entstehen nur, wenn das Gegenstück noch frei ist. Liefert die Anzahl.
 */
export function restoreHotspots(p, records) {
  const restored = [];
  for (const { sceneId, index, hotspot } of records) {
    const scene = p.scenes.find((s) => s.id === sceneId);
    if (!scene || scene.hotspots.some((h) => h.id === hotspot.id)) continue;
    if (hotspot.type === "nav" && !p.scenes.some((s) => s.id === hotspot.target)) continue;
    const copy = structuredClone(hotspot);
    scene.hotspots.splice(Math.min(index, scene.hotspots.length), 0, copy);
    restored.push(copy);
  }
  for (const h of restored) {
    if (!h.reverseId) continue;
    const partner = p.scenes.find((s) => s.id === h.target)?.hotspots.find((x) => x.id === h.reverseId);
    if (partner && (!partner.reverseId || partner.reverseId === h.id)) partner.reverseId = h.id;
    else {
      delete h.reverseId;
      delete h.reverseAuto;
    }
  }
  return restored.length;
}

/* ── Abläufe ──────────────────────────────────────────────────────────────── */

/** Was die Fehlerleiste nach einem gescheiterten Speichern sagt und ob ein neuer Versuch lohnt. */
/** Hat der Dienst den Stand selbst abgelehnt? Dann hilft kein neuer Versuch, nur Verwerfen. */
export const saveRejected = (e) => e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403;
export function saveFailure(e) {
  // Ohne Antwort oder mit Serverfehler lohnt ein neuer Versuch, eine Ablehnung bleibt eine Ablehnung.
  if (!e.status || e.status >= 500)
    return { retry: true, text: "Der Server ist nicht erreichbar. Deine Änderungen bleiben in diesem Fenster erhalten; ein neuer Versuch folgt automatisch." };
  // 413 kommt auch vom Proxy, dann ohne eigene Meldung.
  if (e.status === 413)
    return { retry: false, text: "Der Entwurf ist zu groß zum Speichern. Bitte die Seite neu laden; was seit dem letzten Speichern geändert wurde, fehlt danach." };
  return { retry: false, text: e.message + " Deine Änderungen bleiben in diesem Fenster erhalten." };
}

/** Macht ein Rückgängig ungültig, sobald Rundgang oder Standort nicht mehr dieselben sind. */
export function boundUndo(currentProject, scene, fn) {
  const owner = currentProject();
  return () => {
    const now = currentProject();
    if (!owner || now !== owner || (scene && !now.scenes.includes(scene))) return;
    return fn();
  };
}
/** Speichert, bis keine Änderung mehr offen ist. Fehler brechen ab, die Versuche sind begrenzt. */
export async function saveUntilClean(save, isDirty, limit = 5) {
  for (let i = 0; isDirty(); i++) {
    if (i >= limit) throw Error("Der Entwurf ändert sich laufend. Bitte gleich noch einmal versuchen.");
    await save();
  }
}
/** Entfernt einen Standort und alle Übergänge dorthin (sonst lehnt domain.mjs den Stand ab). */
export function removeScene(p, sceneId) {
  p.scenes = p.scenes.filter((s) => s.id !== sceneId);
  for (const s of p.scenes)
    s.hotspots = s.hotspots.filter((h) => !(h.type === "nav" && h.target === sceneId));
  // Rückwege, deren Gegenstück mit dem Standort verschwunden ist, sind jetzt einfache Übergänge.
  const ids = new Set(p.scenes.flatMap((s) => s.hotspots.map((h) => h.id)));
  for (const s of p.scenes)
    for (const h of s.hotspots)
      if (h.reverseId && !ids.has(h.reverseId)) {
        delete h.reverseId;
        delete h.reverseAuto;
      }
}
