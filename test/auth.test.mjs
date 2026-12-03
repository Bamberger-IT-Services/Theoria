import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuth, clientIp, parseCookies, safeEqual, SESSION_TTL_MS, LOCK_MS } from "../auth.mjs";

const PASSWORD = "richtig-und-lang-genug";
function req({ ip = "10.0.0.1", cookie, headers = {} } = {}) {
  return { headers: { ...(cookie ? { cookie } : {}), ...headers }, socket: { remoteAddress: ip } };
}
const cookieOf = (result) => result.headers["Set-Cookie"].split(";")[0];

test("Sitzung: Anmelden, Cookie-Attribute, Abmelden, Ablauf nach 8 h", () => {
  let t = 1_000_000;
  const events = [];
  const auth = createAuth({ password: PASSWORD, now: () => t, log: (e, f) => events.push([e, f]) });
  assert.equal(auth.check(req()).ok, false);
  const ok = auth.login(req(), { password: PASSWORD });
  assert.equal(ok.status, 200);
  assert.match(ok.headers["Set-Cookie"], /HttpOnly; SameSite=Strict; Max-Age=28800$/);
  assert.doesNotMatch(ok.headers["Set-Cookie"], /Secure/);
  const cookie = cookieOf(ok);
  assert.equal(auth.check(req({ cookie })).via, "session");
  assert.equal(auth.info(req({ cookie })).csrfToken, ok.body.csrfToken);
  t += SESSION_TTL_MS - 1;
  assert.equal(auth.check(req({ cookie })).ok, true);
  t += 2;
  assert.equal(auth.check(req({ cookie })).ok, false, "Sitzung abgelaufen");
  const second = cookieOf(auth.login(req(), { password: PASSWORD }));
  assert.match(auth.logout(req({ cookie: second })).headers["Set-Cookie"], /Max-Age=0/);
  assert.equal(auth.check(req({ cookie: second })).ok, false, "nach Abmelden ungültig");
  assert.deepEqual(events.map((e) => e[0]), ["login_success", "login_success", "logout"]);
  assert.ok(!JSON.stringify(events).includes(PASSWORD));
});

test("Secure und __Host-Präfix nur hinter TRUST_PROXY", () => {
  const auth = createAuth({ password: PASSWORD, trustProxy: true });
  const r = auth.login(req(), { password: PASSWORD });
  assert.match(r.headers["Set-Cookie"], /^__Host-helios_session=.*; Secure$/);
});

test("Sperre nach 5 Fehlversuchen je IP für 15 Minuten, Meldung mit Wartezeit", () => {
  let t = 0;
  const events = [];
  const auth = createAuth({ password: PASSWORD, now: () => t, log: (e) => events.push(e) });
  for (let i = 1; i <= 4; i++) {
    const r = auth.login(req(), { password: "falsch" });
    assert.equal(r.status, 401);
    assert.match(r.body.error, new RegExp(`Noch ${5 - i} Versuch`));
  }
  const locked = auth.login(req(), { password: "falsch" });
  assert.equal(locked.status, 429);
  assert.match(locked.body.error, /15 Minuten gesperrt/);
  assert.equal(locked.headers["Retry-After"], "900");
  // auch das richtige Passwort hilft während der Sperre nicht
  t += 5 * 60 * 1000;
  const still = auth.login(req(), { password: PASSWORD });
  assert.equal(still.status, 429);
  assert.match(still.body.error, /10 Minuten/);
  // andere IP ist nicht betroffen
  assert.equal(auth.login(req({ ip: "10.0.0.2" }), { password: PASSWORD }).status, 200);
  t += LOCK_MS;
  assert.equal(auth.login(req(), { password: PASSWORD }).status, 200);
  assert.ok(events.includes("login_lockout") && events.includes("login_blocked"));
});

test("X-Forwarded-For nur mit TRUST_PROXY, dann der vom Proxy angehängte Eintrag", () => {
  const r = req({ ip: "172.18.0.5", headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" } });
  assert.equal(clientIp(r, false), "172.18.0.5");
  assert.equal(clientIp(r, true), "203.0.113.9");
  // gefälschter Header ohne TRUST_PROXY umgeht die Sperre nicht
  let t = 0;
  const auth = createAuth({ password: PASSWORD, now: () => t });
  for (let i = 0; i < 5; i++)
    auth.login(req({ headers: { "x-forwarded-for": "9.9.9." + i } }), { password: "x" });
  assert.equal(auth.login(req(), { password: PASSWORD }).status, 429);
});

test("CSRF-Token: nur passender Token der Sitzung gilt", () => {
  const auth = createAuth({ password: PASSWORD });
  const ok = auth.login(req(), { password: PASSWORD });
  const cookie = cookieOf(ok);
  const access = auth.check(req({ cookie }));
  assert.equal(auth.csrfOk(req({ cookie }), access), false);
  assert.equal(auth.csrfOk(req({ cookie, headers: { "x-csrf-token": "falsch" } }), access), false);
  assert.equal(auth.csrfOk(req({ cookie, headers: { "x-csrf-token": ok.body.csrfToken } }), access), true);
});

test("HTTP-Basic nur mit ALLOW_BASIC_AUTH, zählt bei der Sperre mit", () => {
  const basic = (pw, user = "helios") => ({ authorization: "Basic " + Buffer.from(user + ":" + pw).toString("base64") });
  const off = createAuth({ password: PASSWORD });
  assert.equal(off.check(req({ headers: basic(PASSWORD) })).ok, false);
  const on = createAuth({ password: PASSWORD, allowBasic: true });
  assert.equal(on.check(req({ headers: basic(PASSWORD) })).via, "basic");
  assert.equal(on.check(req({ headers: basic(PASSWORD, "admin") })).ok, false);
  for (let i = 0; i < 4; i++) on.check(req({ headers: basic("falsch") }));
  assert.equal(on.check(req({ headers: basic(PASSWORD) })).response.status, 429);
});

test("Ohne Passwort (Entwicklung) offen; Hilfsfunktionen", () => {
  const auth = createAuth({ password: "" });
  assert.equal(auth.check(req()).via, "open");
  assert.equal(auth.info(req()).authRequired, false);
  assert.deepEqual(parseCookies("a=1; b=2; a=3"), { a: "1", b: "2" });
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abcd"), false);
});
