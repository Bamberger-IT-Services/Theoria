// Hilfsfunktionen für Servertests: Start mit freien Ports (PORT=0), Anmeldung.
import { spawn } from "node:child_process";
import { generateSecretKey } from "../secrets.mjs";

export const TEST_PASSWORD = "test-only-password-1234";

/** Startet server.mjs; liefert { proc, ports, logs, stop, base(mode) }. */
export async function startServer(extraEnv = {}) {
  const env = {
    ...process.env,
    PORT: "0",
    NODE_ENV: "production",
    EDITOR_PASSWORD: TEST_PASSWORD,
    SECRET_KEY: generateSecretKey(),
    ...extraEnv,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  const proc = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("..", import.meta.url),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logs = [];
  let stderr = "";
  let buffer = "";
  const ports = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Serverstart nach 10 Sekunden nicht bestätigt")), 10000);
    proc.stdout.on("data", (d) => {
      buffer += d;
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        try {
          const entry = JSON.parse(line);
          logs.push(entry);
          if (entry.event === "start") {
            clearTimeout(timer);
            resolve(entry.ports);
          }
        } catch {
          logs.push({ raw: line });
        }
      }
    });
    proc.stderr.on("data", (d) => (stderr += d));
    proc.once("error", reject);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(Object.assign(Error("Server beendet " + code + ": " + stderr), { code, stderr }));
    });
  });
  return {
    proc,
    ports,
    logs,
    base: (mode) => "http://127.0.0.1:" + (ports[mode] ?? ports.combined),
    async stop() {
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      const done = new Promise((r) => proc.once("exit", r));
      proc.kill();
      await done;
    },
  };
}

/** Startet server.mjs und erwartet einen Abbruch; liefert { code, stderr }. */
export function expectStartFailure(extraEnv) {
  return startServer(extraEnv).then(
    async (s) => {
      await s.stop();
      throw Error("Server ist unerwartet gestartet.");
    },
    (e) => ({ code: e.code, stderr: e.stderr ?? e.message }),
  );
}

/** Meldet an und liefert Header für weitere Anfragen (Cookie + CSRF + Origin). */
export async function login(base, password = TEST_PASSWORD) {
  const r = await fetch(base + "/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ password }),
  });
  if (r.status !== 200) throw Error("Anmeldung fehlgeschlagen: " + r.status);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const { csrfToken } = await r.json();
  return {
    cookie,
    csrfToken,
    headers: {
      Cookie: cookie,
      "X-CSRF-Token": csrfToken,
      Origin: base,
      "Content-Type": "application/json",
    },
  };
}
