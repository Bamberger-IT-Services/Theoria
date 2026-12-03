import { normalizeYaw } from "./project-state.js";
import { icon } from "./icons.js";
import * as T from "./three.module.js";

const VIEW_INTERVAL = 120; // Millisekunden zwischen zwei onView-Aufrufen
const FOLLOW = 0.28; // Nachführung je Bild (Design-Übergabe, Abschnitt 6.13)

/**
 * Panorama mit Hotspots.
 * Fünfter Parameter (optional, Besucheransicht braucht ihn nicht):
 *   editable       Hotspots lassen sich ziehen und mit Pfeiltasten verschieben
 *   selected       Kennung des ausgewählten Hotspots
 *   onView(view)   gedrosselt: { yaw, pitch, fov, hfov } in Grad
 *   onHotspotMove(h, phase)  phase "move" während des Ziehens, sonst "end"
 */
export function panorama(host, scene, onPlace, onNavigate, options = {}) {
  const { editable = false, onView, onHotspotMove } = options;
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.append(renderer.domElement);
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(75, 1, 0.1, 1100);
  // yaw/pitch = Ziel der Bewegung, shownYaw/shownPitch = aktuell gezeigter Blick.
  let yaw = scene.yaw || 0,
    pitch = scene.pitch || 0,
    shownYaw = yaw,
    shownPitch = pitch,
    drag = null,
    moved = false,
    selected = options.selected ?? null,
    lastView = 0,
    reported = "",
    disposed = false;
  const follow = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : FOLLOW;
  const geometry = new T.SphereGeometry(500, 60, 40);
  geometry.scale(-1, 1, 1);
  const texture = new T.TextureLoader().load(scene.image);
  texture.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({ map: texture });
  world.add(new T.Mesh(geometry, material));
  const canvas = renderer.domElement;
  /** Blickrichtung (Grad) unter einem Bildschirmpunkt. */
  function pointAt(e) {
    const r = canvas.getBoundingClientRect();
    const vector = new T.Vector3(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      (-(e.clientY - r.top) / r.height) * 2 + 1,
      0.5,
    )
      .unproject(camera)
      .normalize();
    return {
      yaw: T.MathUtils.radToDeg(Math.atan2(vector.z, vector.x)),
      pitch: T.MathUtils.radToDeg(Math.asin(vector.y)),
    };
  }
  function draggable(b, h) {
    let start = null,
      dragged = false;
    b.onpointerdown = (e) => {
      if (e.button) return;
      start = { x: e.clientX, y: e.clientY, yaw: h.yaw, pitch: h.pitch };
      dragged = false;
      b.setPointerCapture(e.pointerId);
    };
    b.onpointermove = (e) => {
      if (!start) return;
      if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
      dragged = true;
      b.classList.add("marker--dragging");
      Object.assign(h, pointAt(e));
      onHotspotMove?.(h, "move");
    };
    b.onpointerup = () => {
      if (dragged) onHotspotMove?.(h, "end");
      b.classList.remove("marker--dragging");
      start = null;
    };
    b.onpointercancel = () => {
      if (dragged) {
        h.yaw = start.yaw;
        h.pitch = start.pitch;
        onHotspotMove?.(h, "move");
      }
      b.classList.remove("marker--dragging");
      start = null;
      dragged = false;
    };
    b.onkeydown = (e) => {
      const step = e.shiftKey ? 5 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (!delta) return;
      e.preventDefault();
      h.yaw = normalizeYaw(h.yaw + delta[0]);
      h.pitch = Math.max(-90, Math.min(90, h.pitch + delta[1]));
      onHotspotMove?.(h, "end");
    };
    return () => {
      const wasDragged = dragged;
      dragged = false;
      return wasDragged;
    };
  }
  function marker(h) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "marker";
    b.dataset.type = h.type;
    b.dataset.id = h.id;
    b.append(icon(h.type === "info" ? "info" : "arrow-up", 20));
    const wasDragged = editable ? draggable(b, h) : () => false;
    b.onclick = (e) => {
      e.stopPropagation();
      if (!wasDragged()) onNavigate(h);
    };
    host.append(b);
    return { h, b };
  }
  function describe({ h, b }) {
    b.title = h.label;
    b.dataset.label = h.label;
    b.setAttribute("aria-label", h.label);
    const on = h.id === selected;
    b.classList.toggle("marker--selected", on);
    if (editable) b.setAttribute("aria-pressed", String(on));
  }
  let markers = (scene.hotspots || []).map(marker);
  markers.forEach(describe);
  const observer = new ResizeObserver(() => {
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  });
  observer.observe(host);
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    "360-Grad-Panorama " +
      scene.name +
      ". Mit den Pfeiltasten umsehen, mit Plus und Minus zoomen.",
  );
  canvas.onkeydown = (e) => {
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-"].includes(
        e.key,
      )
    )
      e.preventDefault();
    if (e.key === "ArrowLeft") yaw -= 5;
    if (e.key === "ArrowRight") yaw += 5;
    if (e.key === "ArrowUp") pitch = Math.min(85, pitch + 5);
    if (e.key === "ArrowDown") pitch = Math.max(-85, pitch - 5);
    if (e.key === "+") camera.fov = Math.max(30, camera.fov - 5);
    if (e.key === "-") camera.fov = Math.min(100, camera.fov + 5);
    camera.updateProjectionMatrix();
    // Tastaturweg zum Klick: setzt in die Bildmitte, also genau auf die Blickrichtung.
    if (e.key === "Enter" && onPlace) {
      e.preventDefault();
      onPlace({ yaw: normalizeYaw(yaw), pitch, keyboard: true });
    }
  };
  canvas.onpointercancel = () => {
    drag = null;
  };
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY, yaw, pitch };
    moved = false;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
    yaw = drag.yaw - dx * 0.16;
    pitch = Math.max(-85, Math.min(85, drag.pitch + dy * 0.16));
  };
  canvas.onpointerup = (e) => {
    if (drag && !moved && onPlace) onPlace(pointAt(e));
    drag = null;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    camera.fov = Math.max(30, Math.min(100, camera.fov + e.deltaY * 0.03));
    camera.updateProjectionMatrix();
  };
  function reportView() {
    const now = performance.now();
    if (!onView || now - lastView < VIEW_INTERVAL) return;
    const view = { yaw: normalizeYaw(shownYaw), pitch: shownPitch, fov: camera.fov };
    const key = [view.yaw.toFixed(1), view.pitch.toFixed(1), view.fov.toFixed(1)].join();
    if (key === reported) return;
    reported = key;
    lastView = now;
    const half = T.MathUtils.degToRad(camera.fov / 2);
    view.hfov = T.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) * camera.aspect));
    onView(view);
  }
  renderer.setAnimationLoop(() => {
    shownYaw += (yaw - shownYaw) * follow;
    shownPitch += (pitch - shownPitch) * follow;
    if (Math.abs(yaw - shownYaw) < 0.01) shownYaw = yaw;
    if (Math.abs(pitch - shownPitch) < 0.01) shownPitch = pitch;
    const y = T.MathUtils.degToRad(shownYaw),
      p = T.MathUtils.degToRad(shownPitch);
    camera.lookAt(
      Math.cos(p) * Math.cos(y),
      Math.sin(p),
      Math.cos(p) * Math.sin(y),
    );
    camera.updateMatrixWorld();
    const direction = camera.getWorldDirection(new T.Vector3());
    for (const { h, b } of markers) {
      const hy = T.MathUtils.degToRad(h.yaw),
        hp = T.MathUtils.degToRad(h.pitch),
        v = new T.Vector3(
          Math.cos(hp) * Math.cos(hy),
          Math.sin(hp),
          Math.cos(hp) * Math.sin(hy),
        );
      const visible = v.dot(direction) > 0;
      v.project(camera);
      b.hidden = !visible || Math.abs(v.x) > 1 || Math.abs(v.y) > 1;
      b.style.left = (v.x + 1) * 50 + "%";
      b.style.top = (-v.y + 1) * 50 + "%";
    }
    renderer.render(world, camera);
    reportView();
  });
  return {
    zoom: (delta) => { camera.fov = Math.max(30, Math.min(100, camera.fov + delta)); camera.updateProjectionMatrix(); },
    view: () => ({ yaw: normalizeYaw(yaw), pitch }),
    /** Dreht auf dem kürzesten Weg zur Blickrichtung (mit Nachführung). */
    lookAt(targetYaw, targetPitch) {
      yaw += normalizeYaw(targetYaw - yaw);
      pitch = Math.max(-85, Math.min(85, targetPitch));
    },
    /** Hebt einen Hotspot hervor; null hebt die Auswahl auf. */
    select(id) {
      selected = id ?? null;
      markers.forEach(describe);
    },
    /** Zeichnet die Hotspots neu, etwa nach Anlegen, Löschen oder neuer Beschriftung. */
    setHotspots(list) {
      for (const { b } of markers) b.remove();
      markers = list.map(marker);
      markers.forEach(describe);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      renderer.setAnimationLoop(null);
      renderer.dispose();
      renderer.forceContextLoss(); // sonst sammeln sich bei Standortwechseln WebGL-Kontexte an
      geometry.dispose();
      texture.dispose();
      material.dispose();
      host.replaceChildren();
    },
  };
}
