// Anmeldung in der Verwaltung – bewusst getrennt von app.js/ai-ui.js gehalten.
// 1. Schreibende Anfragen an /api/ bekommen den CSRF-Token der Sitzung (X-CSRF-Token).
// 2. Antwortet die API mit 401, geht es zur Anmeldeseite (Sitzung abgelaufen).
// 3. Abmelden: Element mit data-action="logout" (sonst Schaltfläche in der Kopfzeile).
// Basis-Pfad (BASE_PATH) steht als meta im HTML; leer = Wurzel.
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
const nativeFetch = window.fetch.bind(window);
let session;
function loadSession() {
  session ??= nativeFetch(BASE + "/api/session", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : { authRequired: true, authenticated: false }))
    .catch(() => ({ authRequired: true, authenticated: false }));
  return session;
}
function toLogin() {
  location.assign(BASE + "/login?weiter=" + encodeURIComponent(location.pathname.slice(BASE.length) + location.search));
}
function isOwnApi(input) {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  return url.origin === location.origin && url.pathname.startsWith(BASE + "/api/") && !url.pathname.startsWith(BASE + "/api/public/");
}
window.fetch = async (input, init = {}) => {
  if (!isOwnApi(input)) return nativeFetch(input, init);
  const method = String(init.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const withToken = async () => {
    const s = await loadSession();
    if (!s.csrfToken) return init;
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    headers.set("X-CSRF-Token", s.csrfToken);
    return { ...init, headers };
  };
  const writes = method !== "GET" && method !== "HEAD";
  let response = await nativeFetch(input, writes ? await withToken() : init);
  // Sitzung inzwischen erneuert (z. B. Anmeldung in anderem Tab): Token einmal neu holen.
  if (writes && response.status === 403 && typeof init.body !== "object") {
    session = undefined;
    response = await nativeFetch(input, await withToken());
  }
  if (response.status === 401) toLogin();
  return response;
};
async function logout() {
  await window.fetch(BASE + "/api/logout", { method: "POST" }).catch(() => {});
  location.assign(BASE + "/login");
}
loadSession().then((s) => {
  if (!s.authRequired) return;
  if (!s.authenticated) return toLogin();
  let trigger = document.querySelector('[data-action="logout"]');
  if (!trigger) {
    const header = document.querySelector("header");
    if (!header) return;
    trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "logout";
    trigger.textContent = "Abmelden";
    trigger.dataset.action = "logout";
    header.append(trigger);
  }
  trigger.hidden = false;
  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    logout();
  });
});
