// Anmeldung für die Verwaltung: Sitzungs-Cookie, CSRF-Token, Sperre nach
// Fehlversuchen. Sitzungen liegen im Speicher (nach Neustart neu anmelden).
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 1000;
const MAX_TRACKED_IPS = 10000;
const GLOBAL_WINDOW_MS = 60 * 1000;
const MAX_GLOBAL_FAILS = 60;

const digest = (text) => createHash("sha256").update(String(text), "utf8").digest();
/** Zeitkonstanter Vergleich (auch bei unterschiedlicher Länge). */
export function safeEqual(a, b) {
  return timingSafeEqual(digest(a), digest(b));
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (!Object.hasOwn(out, name)) out[name] = part.slice(i + 1).trim();
  }
  return out;
}

const plainIp = (ip) => String(ip || "").replace(/^::ffff:(?=\d+\.)/i, "");

/** Prüffunktion aus TRUSTED_PROXIES (IP oder CIDR, getrennt durch Leerzeichen oder Komma). */
export function proxyList(text = "") {
  const list = new BlockList();
  const entries = String(text).split(/[\s,]+/).filter(Boolean);
  for (const entry of entries) {
    const [address, prefix, ...rest] = entry.split("/");
    const family = isIP(address) === 6 ? "ipv6" : isIP(address) === 4 ? "ipv4" : null;
    const bits = Number(prefix);
    if (!family || rest.length || (prefix !== undefined && !(/^\d+$/.test(prefix) && bits <= (family === "ipv6" ? 128 : 32))))
      throw Error("TRUSTED_PROXIES enthält keine gültige Adresse: " + entry);
    if (prefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, bits, family);
  }
  if (!entries.length) return null;
  return (ip) => {
    const plain = plainIp(ip);
    const family = isIP(plain) === 6 ? "ipv6" : isIP(plain) === 4 ? "ipv4" : null;
    return !!family && list.check(plain, family);
  };
}

/** Schlüssel für Sperren: IPv6 je /64, weil ein Anschluss meist ein ganzes Netz hat. */
export function ipKey(ip) {
  const plain = plainIp(ip);
  if (isIP(plain) !== 6) return plain;
  const [head, tail = ""] = plain.split("%")[0].toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = plain.includes("::")
    ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * Client-IP. X-Forwarded-For nur hinter vertrauenswürdigem Proxy (letzter
 * Eintrag = vom Proxy angehängt). trust: false, true oder Prüffunktion für die
 * Gegenstelle (TRUSTED_PROXIES).
 */
export function clientIp(req, trust) {
  const peer = req.socket?.remoteAddress;
  if (typeof trust === "function" ? trust(peer) : trust) {
    const forwarded = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (forwarded.length) return forwarded.at(-1).slice(0, 64);
  }
  return peer || "unbekannt";
}

export function createAuth({
  password = "",
  trustProxy = false,
  proxyTrust = trustProxy,
  allowBasic = false,
  basePath = "",
  now = Date.now,
  log = () => {},
} = {}) {
  const enabled = password !== "";
  const sessions = new Map();
  const attempts = new Map();
  let globalFails = { start: 0, count: 0 };
  // __Host- verlangt Path=/. Unter einem Basis-Pfad gilt das Cookie nur für diesen Pfad (__Secure-).
  const cookieName = trustProxy
    ? basePath
      ? "__Secure-helios_session"
      : "__Host-helios_session"
    : "helios_session";

  function cookie(value, maxAgeSeconds) {
    return (
      `${cookieName}=${value}; Path=${basePath || "/"}; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}` +
      (trustProxy ? "; Secure" : "")
    );
  }

  function prune() {
    const t = now();
    for (const [id, s] of sessions) if (s.expires <= t) sessions.delete(id);
    while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  }

  /** Läuft bei jedem Fehlversuch: Abgelaufenes entfernen, harte Obergrenze halten. */
  function pruneAttempts() {
    const t = now();
    for (const [ip, a] of attempts)
      if (a.lockedUntil <= t && t - a.last > LOCK_MS) attempts.delete(ip);
    while (attempts.size >= MAX_TRACKED_IPS) attempts.delete(attempts.keys().next().value);
  }

  function lockState(ip) {
    const a = attempts.get(ip);
    if (!a) return null;
    const t = now();
    if (a.lockedUntil > t) return { remainingMs: a.lockedUntil - t };
    return null;
  }

  function lockedResult(ip, remainingMs) {
    const minutes = Math.max(1, Math.ceil(remainingMs / 60000));
    return {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(remainingMs / 1000)) },
      body: {
        error: `Zu viele Fehlversuche. Die Anmeldung ist für ${minutes} ${minutes === 1 ? "Minute" : "Minuten"} gesperrt.`,
        retryAfterSeconds: Math.ceil(remainingMs / 1000),
      },
    };
  }

  /** Prüft ein Passwort mit Sperre je IP. Liefert null bei Erfolg, sonst eine Antwort. */
  function verify(address, candidate, via) {
    const ip = ipKey(address);
    const lock = lockState(ip);
    if (lock) {
      log("login_blocked", { ip, via });
      return lockedResult(ip, lock.remainingMs);
    }
    const globalRest = globalFails.start + GLOBAL_WINDOW_MS - now();
    if (globalFails.count >= MAX_GLOBAL_FAILS && globalRest > 0) {
      log("login_blocked", { ip, via, global: true });
      return lockedResult(ip, globalRest);
    }
    const ok = typeof candidate === "string" && candidate.length <= 1024 && safeEqual(candidate, password);
    if (ok) {
      attempts.delete(ip);
      return null;
    }
    const t = now();
    if (t - globalFails.start >= GLOBAL_WINDOW_MS) globalFails = { start: t, count: 0 };
    globalFails.count++;
    pruneAttempts();
    let a = attempts.get(ip);
    if (!a || t - a.last > LOCK_MS) a = { fails: 0, last: t, lockedUntil: 0 };
    a.fails++;
    a.last = t;
    attempts.set(ip, a);
    log("login_failed", { ip, via, attempt: a.fails });
    if (a.fails >= MAX_FAILS) {
      a.fails = 0;
      a.lockedUntil = t + LOCK_MS;
      log("login_lockout", { ip, via, minutes: LOCK_MS / 60000 });
      return lockedResult(ip, LOCK_MS);
    }
    return {
      status: 401,
      body: {
        error: `Passwort falsch. Noch ${MAX_FAILS - a.fails} ${MAX_FAILS - a.fails === 1 ? "Versuch" : "Versuche"}, dann wird die Anmeldung für ${LOCK_MS / 60000} Minuten gesperrt.`,
      },
    };
  }

  function sessionFrom(req) {
    const id = parseCookies(req.headers.cookie)[cookieName];
    if (!id || !/^[A-Za-z0-9_-]{43}$/.test(id)) return null;
    const s = sessions.get(id);
    if (!s) return null;
    if (s.expires <= now()) {
      sessions.delete(id);
      return null;
    }
    return s;
  }

  return {
    enabled,
    cookieName,
    /** POST /api/login */
    login(req, input) {
      const ip = clientIp(req, proxyTrust);
      if (!enabled) return { status: 200, body: { ok: true } };
      const failure = verify(ip, input?.password, "form");
      if (failure) return failure;
      prune();
      const old = sessionFrom(req);
      if (old) sessions.delete(old.id); // Sitzungskennung bei Anmeldung erneuern
      const id = randomBytes(32).toString("base64url");
      const session = {
        id,
        csrf: randomBytes(32).toString("base64url"),
        expires: now() + SESSION_TTL_MS,
      };
      sessions.set(id, session);
      log("login_success", { ip });
      return {
        status: 200,
        headers: { "Set-Cookie": cookie(id, SESSION_TTL_MS / 1000) },
        body: { ok: true, csrfToken: session.csrf },
      };
    },
    /** POST /api/logout */
    logout(req) {
      const s = sessionFrom(req);
      if (s) {
        sessions.delete(s.id);
        log("logout", { ip: clientIp(req, proxyTrust) });
      }
      return { status: 200, headers: { "Set-Cookie": cookie("", 0) }, body: { ok: true } };
    },
    /** GET /api/session */
    info(req) {
      if (!enabled) return { authRequired: false, authenticated: true };
      const s = sessionFrom(req);
      return s
        ? { authRequired: true, authenticated: true, csrfToken: s.csrf, expiresAt: new Date(s.expires).toISOString() }
        : { authRequired: true, authenticated: false };
    },
    /**
     * Prüft die Anfrage. Ergebnis: { ok: true, via } oder { ok: false, response }.
     * via: "open" (keine Anmeldung nötig), "session" oder "basic".
     */
    check(req) {
      if (!enabled) return { ok: true, via: "open" };
      const s = sessionFrom(req);
      if (s) return { ok: true, via: "session", session: s };
      const header = String(req.headers.authorization || "");
      if (allowBasic && header.startsWith("Basic ")) {
        const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
        const sep = decoded.indexOf(":");
        const user = sep < 0 ? "" : decoded.slice(0, sep);
        const failure = verify(clientIp(req, proxyTrust), user === "helios" ? decoded.slice(sep + 1) : null, "basic");
        if (!failure) return { ok: true, via: "basic" };
        return { ok: false, response: failure };
      }
      return { ok: false, response: { status: 401, body: { error: "Anmeldung erforderlich." } } };
    },
    /** CSRF: Sitzungen brauchen den Token im Header X-CSRF-Token. */
    csrfOk(req, result) {
      if (result.via !== "session") return true;
      const token = req.headers["x-csrf-token"];
      return typeof token === "string" && safeEqual(token, result.session.csrf);
    },
    _sessions: sessions,
    _attempts: attempts,
  };
}
