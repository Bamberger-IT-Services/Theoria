// Anmeldeseite der Verwaltung (ohne Inline-Skript, CSP-tauglich).
const form = document.querySelector("#login-form"),
  input = document.querySelector("#password"),
  error = document.querySelector("#login-error"),
  submit = document.querySelector("#login-submit");
function showError(text) {
  error.textContent = text;
  error.hidden = !text;
  input.setAttribute("aria-invalid", text ? "true" : "false");
}
// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
function target() {
  // nur Ziele auf dieser Adresse (keine offene Weiterleitung, auch nicht über //, \\ oder Steuerzeichen)
  try {
    const next = new URL(new URLSearchParams(location.search).get("weiter") || "/", location.origin);
    // Mehrere führende Schräg- bzw. Backslashes ergäben mit leerem BASE eine protokollrelative Adresse („//fremd.de“) – Open Redirect.
    const pfad = "/" + next.pathname.replace(/^[\/\\]+/, "");
    if (next.origin !== location.origin || pfad.startsWith("/login")) return BASE + "/";
    return BASE + pfad + next.search + next.hash;
  } catch {
    return BASE + "/";
  }
}
let timer;
function lockFor(seconds) {
  clearInterval(timer);
  const until = Date.now() + seconds * 1000;
  submit.disabled = true;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(timer);
      submit.disabled = false;
      showError("");
      return;
    }
    const minutes = Math.ceil(left / 60);
    showError(
      `Zu viele Fehlversuche. Die Anmeldung ist noch ${minutes} ${minutes === 1 ? "Minute" : "Minuten"} gesperrt.`,
    );
  };
  tick();
  timer = setInterval(tick, 15000);
}
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!input.value) {
    showError("Bitte das Passwort eingeben.");
    input.focus();
    return;
  }
  submit.disabled = true;
  submit.textContent = "Wird geprüft …";
  try {
    const r = await fetch(BASE + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: input.value }),
    });
    const json = await r.json().catch(() => ({}));
    if (r.ok) {
      location.assign(target());
      return;
    }
    input.value = "";
    if (r.status === 429 && json.retryAfterSeconds) {
      submit.textContent = "Anmelden";
      lockFor(json.retryAfterSeconds);
      return;
    }
    showError(json.error || "Anmeldung fehlgeschlagen.");
    input.focus();
  } catch {
    showError("Der Dienst ist nicht erreichbar. Bitte später erneut versuchen.");
  }
  submit.disabled = false;
  submit.textContent = "Anmelden";
});
input.focus();
