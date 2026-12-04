// Dialog „Veröffentlichungsziele“ (nur Verwaltung, anwendungsweit). Das Formular speichert
// beim Testen, weil Test und Fingerabdruck auf dem Server am Ziel hängen. Zugangsdaten gehen
// nur in eine Richtung: Der Browser schickt sie, er bekommt sie nie zurück.
import { helpLink } from "./help-ui.js";
import { icon } from "./icons.js";
import { targetTip } from "./target-tips.js";
import { builtInTarget } from "./operation.js";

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
// Basis-Pfad (BASE_PATH) aus dem meta-Element der Seite; leer = Wurzel (auch im Export-Paket).
const BASE = (typeof document !== "undefined" && document.querySelector('meta[name="base-path"]')?.content) || "";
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

const TYPES = {
  SFTP: { label: "SFTP", note: "Für eigene Server und die meisten Webhoster. Verschlüsselt über SSH, Port 22." },
  FTPS: { label: "FTPS", note: "Für Webhoster ohne SSH-Zugang. Nur mit Verschlüsselung (TLS) und gültigem Zertifikat, unverschlüsseltes FTP wird nicht angeboten." },
  S3: { label: "S3-kompatibel", note: "Objektspeicher wie AWS S3, Hetzner, IONOS oder MinIO. Der Bucket muss öffentlich lesbar oder über ein CDN erreichbar sein." },
  WebDAV: { label: "WebDAV", note: "Zum Beispiel Nextcloud oder Synology. Nur sinnvoll, wenn der Ordner auch per Web öffentlich ausgeliefert wird." },
};
const server = (type) => [
  ["name", "Name", "z. B. Webserver Firma"],
  ["host", "Host", "ssh.ihr-anbieter.de", "Der Servername aus dem Kundenmenü Ihres Anbieters (Bereich FTP oder SFTP), nur der Name, ohne https:// und ohne Pfad. Muss vom Dienst aus erreichbar sein."],
  ["port", "Port", type === "FTPS" ? "21" : "22", "Steht beim Anbieter. Üblich: 22 für SFTP, 21 für FTPS."],
  ["user", "Benutzer", "rundgang", "Der Benutzername des FTP- oder SFTP-Zugangs. Er weicht oft vom Login ins Kundenmenü ab."],
  ["dir", "Zielordner auf dem Server", "/htdocs/rundgaenge", "Der Ordner auf dem Webspace, mit / am Anfang, z. B. /htdocs/rundgaenge oder /public_html/rundgaenge. Wenn die Rechte reichen, legt die Anwendung ihn an. Jeder Rundgang bekommt darin einen eigenen Unterordner."],
  ["publicUrl", "Öffentliche Adresse dieses Ordners", "https://www.example.de/rundgaenge", "So öffnet man diesen Ordner im Browser: mit https:// und ohne / am Ende. Dient für Links und für den Verbindungstest."],
];
const FIELDS = {
  SFTP: server("SFTP"),
  FTPS: server("FTPS"),
  S3: [
    ["name", "Name", "z. B. Objektspeicher Rundgänge"],
    ["host", "Endpunkt", "https://fsn1.your-objectstorage.com"],
    ["region", "Region", "us-east-1", "Steht beim Anbieter, z. B. fsn1 oder eu-central-1."],
    ["dir", "Bucket und Präfix", "rundgaenge/oeffentlich"],
    ["user", "Zugriffsschlüssel (Access Key)", ""],
    ["publicUrl", "Öffentliche Adresse", "https://cdn.example.de/rundgaenge", "Wird für Links und den Verbindungstest verwendet."],
  ],
  WebDAV: [
    ["name", "Name", "z. B. Nextcloud"],
    ["host", "WebDAV-Adresse", "https://cloud.example.de/remote.php/dav/files/…"],
    ["user", "Benutzer", ""],
    ["publicUrl", "Öffentliche Adresse", "https://…", "Wird für Links und den Verbindungstest verwendet."],
  ],
};
const SECRET_LABEL = { SFTP: "Passwort", FTPS: "Passwort", S3: "Geheimer Schlüssel", WebDAV: "App-Passwort" };

function checkLine(t) {
  if (t.lastCheck?.ok) return ["check", "Verbindung geprüft · " + new Date(t.lastCheck.at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })];
  if (t.lastCheck) return ["alert", "Letzter Test fehlgeschlagen: " + t.lastCheck.message];
  return ["info", "Noch nicht geprüft"];
}
const detail = (t) =>
  (t.type === "S3" ? `${t.host} · ${t.dir}` : t.type === "WebDAV" ? `${t.user} · ${t.host}` : `${t.user}@${t.host}:${t.port} · ${t.dir}`) + " → " + t.publicUrl;

function confirmBox(text, label) {
  return new Promise((resolve) => {
    const d = el("dialog"),
      title = el("h2", "Ziel entfernen?"),
      actions = el("div", null, "dialog-actions");
    title.id = "target-remove-title";
    d.setAttribute("aria-labelledby", title.id);
    let answer = false;
    const cancel = button("Abbrechen", null, () => d.close());
    actions.append(cancel, button(label, null, () => {
      answer = true;
      d.close();
    }, "btn btn-danger"));
    d.append(title, el("p", text), actions);
    d.onclose = () => {
      d.remove();
      resolve(answer);
    };
    document.body.append(d);
    d.showModal();
    cancel.focus();
  });
}

/** Öffnet den Dialog; das Versprechen erfüllt sich beim Schließen. */
export function targetsDialog() {
  return new Promise((resolve) => {
    const dialog = el("dialog", null, "dialog-targets"),
      title = el("h2", "Veröffentlichungsziele"),
      head = el("div", null, "share-head");
    title.id = "targets-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const close = button(null, "x", () => dialog.close(), "btn btn-ghost btn-icon");
    close.setAttribute("aria-label", "Schließen");
    head.append(icon("server", 18), title, close);
    const list = el("div", null, "targets-list");
    const formBox = el("div");
    const add = button("Ziel hinzufügen", "plus", () => openForm(), "btn btn-secondary");
    const message = el("p", null, "dialog-error");
    message.setAttribute("role", "alert");
    message.hidden = true;
    const showError = (e) => {
      message.textContent = e.message;
      message.hidden = false;
    };
    const actions = el("div", null, "dialog-actions");
    actions.append(button("Fertig", null, () => dialog.close(), "btn btn-primary"));
    dialog.append(
      head,
      el("p", "Gilt für die ganze Anwendung. Zugangsdaten werden verschlüsselt auf diesem Server gespeichert und nie wieder angezeigt. Im Rundgang wählen Sie nur noch das Ziel und den Unterordner.", "muted"),
      list,
      add,
      formBox,
      message,
      actions,
    );

    async function refresh() {
      const [targets, info] = await Promise.all([api("targets"), api("distribution").catch(() => null)]);
      const builtIn = el("div", null, "target-row");
      const builtText = el("div", null, "target-text");
      const own = builtInTarget(info);
      builtText.append(el("strong", own.title), el("span", own.text, "muted"));
      builtIn.append(icon("globe", 18), builtText, el("span", "immer aktiv", "tag"));
      list.replaceChildren(builtIn, ...targets.map(row));
    }
    function row(t) {
      const box = el("div", null, "target-row"),
        text = el("div", null, "target-text"),
        name = el("strong", t.name + " "),
        [statusIcon, statusText] = checkLine(t),
        status = el("span", null, "target-check");
      name.append(el("span", t.type, "tag"));
      status.dataset.state = t.lastCheck?.ok ? "ok" : t.lastCheck ? "error" : "open";
      status.append(icon(statusIcon, 13), statusText);
      text.append(name, el("span", detail(t), "muted"), status);
      const edit = button("Bearbeiten", "pencil", () => openForm(t));
      const check = button("Verbindung testen", null, async () => {
        check.disabled = true;
        message.hidden = true;
        try {
          const result = await api(`targets/${encodeURIComponent(t.id)}/test`, "POST");
          // Einen neuen Fingerabdruck bestätigt man im Formular.
          if (result.fingerprint) return openForm(result.target || t, { retest: true });
          await refresh();
        } catch (e) {
          showError(e);
          check.disabled = false;
        }
      });
      const remove = button(null, "trash", async () => {
        if (!(await confirmBox(`„${t.name}“ wird entfernt. Bereits hochgeladene Dateien bleiben auf dem Server.`, "Ziel entfernen"))) return remove.focus();
        try {
          await api("targets/" + encodeURIComponent(t.id), "DELETE");
          await refresh();
          add.focus();
        } catch (e) {
          showError(e);
        }
      }, "btn btn-ghost btn-icon btn-danger-text");
      remove.setAttribute("aria-label", `Ziel „${t.name}“ entfernen`);
      box.append(icon("server", 18), text, edit, check, remove);
      return box;
    }

    function openForm(existing, { retest = false } = {}) {
      message.hidden = true;
      add.hidden = true;
      let target = existing || null;
      let created = false; // beim Testen neu angelegt, Abbrechen nimmt es zurück
      let type = existing?.type || "SFTP";
      let auth = existing?.auth || "key";
      const values = { ...existing };
      const box = el("section", null, "target-form");
      const heading = el("div", null, "share-heading");
      const headingSide = el("div", null, "target-form-side");
      heading.append(el("strong", existing ? "Ziel bearbeiten" : "Neues Ziel"), headingSide);
      const typeGroup = el("div", null, "seg");
      typeGroup.setAttribute("role", "radiogroup");
      typeGroup.setAttribute("aria-label", "Zieltyp");
      for (const [key, { label }] of Object.entries(TYPES)) {
        const option = el("label", null, "seg-option"),
          input = el("input", null, "visually-hidden");
        input.type = "radio";
        input.name = "target-type";
        input.checked = key === type;
        input.onchange = () => {
          collect();
          type = key;
          drawFields();
          dirty();
        };
        option.append(input, el("span", label));
        typeGroup.append(option);
      }
      const typeNote = el("p", null, "field-hint");
      const fields = el("div", null, "share-grid");
      const authBox = el("div");
      const fingerprint = el("div", null, "target-fingerprint");
      fingerprint.hidden = true;
      const status = el("p", null, "target-status");
      const tip = el("p", null, "field-hint target-tip");
      tip.hidden = true;
      const setStatus = (state, message) => {
        status.dataset.state = state;
        status.textContent = message;
        const advice = state === "error" ? targetTip(message) : "";
        tip.textContent = advice ? "Das hilft: " + advice : "";
        tip.hidden = !advice;
      };
      status.setAttribute("role", "status");
      const inputs = {};
      let secretInput = null;
      function collect() {
        for (const [key, input] of Object.entries(inputs)) values[key] = input.value;
        if (secretInput?.value) values.secret = secretInput.value;
      }
      const dirty = () => {
        save.disabled = true;
        setStatus("", "Vor dem Speichern die Verbindung testen. Der Test legt eine kleine Datei an, ruft sie über die öffentliche Adresse ab und löscht sie wieder.");
      };
      function secretField() {
        const box = el("div", null, "field"),
          label = el("label", SECRET_LABEL[type]);
        secretInput = el("input");
        secretInput.type = "password";
        secretInput.id = "target-secret";
        secretInput.autocomplete = "new-password";
        secretInput.placeholder = target?.hasSecret ? "Gespeichert. Leer lassen, um es zu behalten." : "Wird verschlüsselt gespeichert";
        secretInput.oninput = dirty;
        label.htmlFor = secretInput.id;
        box.append(label, secretInput);
        return box;
      }
      async function drawAuth() {
        authBox.replaceChildren();
        secretInput = null;
        if (type !== "SFTP") {
          authBox.append(secretField());
          return;
        }
        const group = el("div", null, "seg");
        group.setAttribute("role", "radiogroup");
        group.setAttribute("aria-label", "Anmeldung");
        for (const [key, label] of [["key", "SSH-Schlüssel"], ["password", "Passwort"]]) {
          const option = el("label", null, "seg-option"),
            input = el("input", null, "visually-hidden");
          input.type = "radio";
          input.name = "target-auth";
          input.checked = key === auth;
          input.onchange = () => {
            auth = key;
            drawAuth();
            dirty();
          };
          option.append(input, el("span", label));
          group.append(option);
        }
        const wrap = el("div", null, "field");
        wrap.append(el("span", "Anmeldung", "field-label"), group);
        authBox.append(wrap);
        if (auth === "password") {
          authBox.append(secretField());
          return;
        }
        const note = el("p", "Empfohlen: Dieser Dienst hat ein eigenes Schlüsselpaar. Den öffentlichen Schlüssel auf dem Webserver in ~/.ssh/authorized_keys des Benutzers eintragen. Ein Passwort wird nicht gespeichert.", "field-hint");
        const code = el("pre", "Wird geladen …", "share-code");
        code.tabIndex = 0;
        code.setAttribute("aria-label", "Öffentlicher SSH-Schlüssel");
        const copied = el("span", null, "muted");
        copied.setAttribute("role", "status");
        const copy = button("Öffentlichen Schlüssel kopieren", "copy", async () => {
          await navigator.clipboard.writeText(code.textContent).then(
            () => (copied.textContent = "Kopiert."),
            () => (copied.textContent = "Kopieren ging nicht. Bitte von Hand markieren."),
          );
        }, "btn btn-ghost btn-small");
        authBox.append(note, code, copy, copied);
        try {
          code.textContent = (await api("ssh-public-key")).publicKey;
        } catch (e) {
          code.textContent = e.message;
        }
      }
      function drawFields() {
        typeNote.textContent = TYPES[type].note;
        fields.replaceChildren();
        for (const key of Object.keys(inputs)) delete inputs[key];
        for (const [key, label, placeholder, hint] of FIELDS[type]) {
          const box = el("div", null, "field"),
            l = el("label", label),
            input = el("input");
          input.id = "target-" + key;
          input.placeholder = placeholder || "";
          input.value = values[key] ?? "";
          input.oninput = dirty;
          input.spellcheck = false;
          l.htmlFor = input.id;
          box.append(l, input);
          if (hint) box.append(el("p", hint, "field-hint"));
          fields.append(box);
          inputs[key] = input;
        }
        drawAuth();
      }
      function done() {
        formBox.replaceChildren();
        add.hidden = false;
        add.focus();
      }
      async function persist() {
        collect();
        const payload = { type, auth: type === "SFTP" ? auth : "password" };
        for (const [key] of FIELDS[type]) payload[key] = values[key];
        if (values.secret) payload.secret = values.secret;
        const path = target ? "targets/" + encodeURIComponent(target.id) : "targets";
        const fresh = !target;
        target = await api(path, "POST", payload);
        created ||= fresh;
        delete values.secret;
        if (secretInput) {
          secretInput.value = "";
          secretInput.placeholder = "Gespeichert. Leer lassen, um es zu behalten.";
        }
      }
      function showFingerprint(result) {
        const changed = result.status === "fingerprint-changed";
        fingerprint.dataset.state = changed ? "changed" : "new";
        const text = el("p", null, "target-fingerprint-text");
        text.append(
          el("strong", changed ? "Fingerabdruck geändert" : "Server zum ersten Mal verbunden"),
          el("span", changed
            ? " Wurde der Server neu installiert? Sonst ist das ein möglicher Angriff. Der Upload bleibt gesperrt. Nur bestätigen, wenn Sie den neuen Wert selbst geprüft haben."
            : " Mit dem Hoster oder ssh-keygen abgleichen und bestätigen."),
        );
        const code = el("code", result.fingerprint);
        const confirm = button(changed ? "Neuen Fingerabdruck bestätigen" : "Fingerabdruck bestätigen", "check", async () => {
          confirm.disabled = true;
          try {
            target = await api(`targets/${encodeURIComponent(target.id)}/trust`, "POST", { fingerprint: result.fingerprint, replace: changed });
            fingerprint.hidden = true;
            await test();
          } catch (e) {
            setStatus("error", e.message);
            confirm.disabled = false;
          }
        }, changed ? "btn btn-danger" : "btn btn-primary");
        fingerprint.replaceChildren(text, code, confirm);
        fingerprint.hidden = false;
        confirm.focus();
      }
      async function test() {
        fingerprint.hidden = true;
        setStatus("busy", "Verbindung wird geprüft …");
        testButton.disabled = save.disabled = true;
        try {
          await persist();
          const result = await api(`targets/${encodeURIComponent(target.id)}/test`, "POST");
          target = result.target;
          await refresh();
          if (result.status === "ok") {
            setStatus("ok", "Verbindung erfolgreich · Schreibrechte im Zielordner vorhanden · Testdatei über die öffentliche Adresse abrufbar");
            save.disabled = false;
          } else if (result.status === "error") {
            setStatus("error", result.message);
          } else {
            setStatus("", "Bitte den Fingerabdruck bestätigen.");
            showFingerprint(result);
          }
        } catch (e) {
          setStatus("error", e.message);
        } finally {
          testButton.disabled = false;
        }
      }
      const testButton = button("Verbindung testen", null, test);
      const save = button("Ziel speichern", null, async () => {
        await refresh().catch(showError);
        done();
      }, "btn btn-primary");
      const cancel = button("Abbrechen", null, async () => {
        // Ein beim Testen angelegtes Ziel gehört zum Abgebrochenen.
        if (created && target) await api("targets/" + encodeURIComponent(target.id), "DELETE").catch(showError);
        await refresh().catch(showError);
        done();
      }, "btn btn-ghost");
      const buttons = el("div", null, "dialog-actions");
      buttons.append(cancel, testButton, save);
      headingSide.append(typeGroup, helpLink("ziel-sftp"), helpLink("webserver-von-null", { label: "Noch keinen Webserver?" }));
      box.append(heading, typeNote, fields, authBox, fingerprint, status, tip, buttons);
      formBox.replaceChildren(box);
      drawFields();
      dirty();
      if (existing?.lastCheck?.ok) save.disabled = false;
      fields.querySelector("input")?.focus();
      if (retest) test();
    }

    dialog.onclose = () => {
      dialog.remove();
      resolve();
    };
    document.body.append(dialog);
    dialog.showModal();
    api("distribution")
      .then((info) => {
        if (info.targetsAvailable) return;
        add.disabled = true;
        showError(Error("Ohne SECRET_KEY lassen sich keine Zugangsdaten speichern. Bitte SECRET_KEY setzen und den Dienst neu starten."));
      })
      .catch(() => {});
    refresh().catch(showError);
  });
}
