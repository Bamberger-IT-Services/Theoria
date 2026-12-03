// Teilen, Einbetten, Export, Veröffentlichungsziele und Upload (Issue #9).
// Gegenstellen sind lokale Simulatoren (test/simulatoren.mjs), nie echte Ziele.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { VIEWER_MODULES, htaccess, writeZip } from "../export.mjs";
import { validate, publicSnapshot, draftChanged } from "../domain.mjs";
import { draftPayload, publicView, slugOf } from "../public/project-state.js";
import { qrMatrix, qrSvg } from "../public/qr.js";
import { embedCode } from "../public/share-ui.js";
import { cleanTarget, generateSshKey, parseOrigins, scrub } from "../targets.mjs";
import { normalizeDir, safeRelative, signS3 } from "../transfer.mjs";
import { login, startServer } from "./helpers.mjs";
import { davSim, ftpsSim, s3Sim, sftpSim, testCertificate } from "./simulatoren.mjs";

const SECRET = "sim-geheimnis-Xy7!unverwechselbar";
const temp = () => mkdtemp(path.join(os.tmpdir(), "helios-teilen-"));
const jpeg = (n, size = 12) => Buffer.concat([Buffer.from([255, 216, 255, n]), Buffer.alloc(size, n)]);
const refOf = (bytes) => `/bilder/${createHash("sha256").update(bytes).digest("hex")}.jpg`;
const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const value = await check();
    if (value) return value;
  }
  throw Error("Zeitlimit im Test");
};

/** Liest ein ZIP aus dem zentralen Verzeichnis, unabhängig vom Schreiber. */
function readZip(zip) {
  const out = new Map();
  let end = zip.length - 22;
  while (zip.readUInt32LE(end) !== 0x06054b50) end--;
  let p = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    assert.equal(zip.readUInt32LE(p), 0x02014b50);
    const method = zip.readUInt16LE(p + 10),
      packed = zip.readUInt32LE(p + 20),
      nameLength = zip.readUInt16LE(p + 28),
      local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLength).toString();
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + packed);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
    p += 46 + nameLength;
  }
  return out;
}

/** Dienst mit zwei Ports und einem veröffentlichten Rundgang; Entwurf weicht davon ab. */
async function setup(env = {}) {
  const dir = env.DATA_DIR || (await temp());
  const server = await startServer({ PUBLIC_PORT: "0", ADMIN_PORT: "0", PUBLIC_ORIGIN: "https://rundgang.example.test", ...env, DATA_DIR: dir });
  const admin = server.base("admin"),
    open = server.base("public");
  const { headers } = await login(admin);
  const call = (route, method = "GET", value) =>
    fetch(admin + "/api/" + route, { method, headers, body: value === undefined ? undefined : JSON.stringify(value) });
  const ok = async (route, method, value) => {
    const r = await call(route, method, value);
    const body = await r.json();
    assert.ok(r.ok, `${route}: ${r.status} ${body.error}`);
    return body;
  };
  async function tour(extra = {}) {
    const p = await ok("projects", "POST", { objectId: "objekt-intern-7", unitId: "einheit-intern-9" });
    const images = {};
    for (const [name, n] of Object.entries({ a: 1, b: 2, thumb: 3, plan: 4, draft: 5 })) {
      const r = await fetch(admin + `/api/projects/${p.id}/images`, { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg" }, body: jpeg(n) });
      assert.equal(r.status, 201);
      images[name] = (await r.json()).image;
    }
    const draft = {
      ...p,
      title: "Musterwohnung </script> EG",
      details: "Interne Notiz nicht freigegeben",
      address: "Beispielstraße 1",
      settings: { showDetails: false, showAddress: true, showFloorplan: true, enquiriesEnabled: true, look: "graphit", font: "manrope" },
      rooms: [{ id: "raum-intern-1", name: "Wohnen", area: "20 m²", source: "ai" }],
      floors: [{ id: "geschoss-intern-1", name: "Erdgeschoss", short: "EG", image: images.plan }],
      scenes: [
        { id: "szene-intern-1", name: "Flur", image: images.a, thumb: images.thumb, roomId: "raum-intern-1", floorId: "geschoss-intern-1", plan: { x: 0.2, y: 0.3 }, planSource: "ai", hotspots: [{ id: "hs-intern-1", type: "nav", label: "Weiter", yaw: 1, pitch: 2, target: "szene-intern-2", reverseId: "hs-intern-2" }] },
        { id: "szene-intern-2", name: "Küche", image: images.b, hotspots: [{ id: "hs-intern-2", type: "info", label: "Hinweis", text: "Text", yaw: 3, pitch: 4 }] },
      ],
      ...extra,
    };
    await ok("projects/" + p.id, "PUT", draft);
    await ok(`projects/${p.id}/publish`, "POST", {});
    // Nach dem Veröffentlichen: Änderungen, die nie im Export landen dürfen.
    const after = { ...draft, title: "Geheimer Entwurfstitel", scenes: [...draft.scenes, { id: "szene-entwurf", name: "Entwurfsraum", image: images.draft, hotspots: [] }] };
    await ok("projects/" + p.id, "PUT", after);
    return { project: await ok("projects/" + p.id), images };
  }
  return { dir, server, admin, open, headers, call, ok, tour, stop: () => server.stop() };
}

const addTarget = (s, input) => s.ok("targets", "POST", input);
async function job(s, id, kinds = ["done", "error", "aborted"]) {
  return until(async () => {
    const { job } = await s.ok(`projects/${id}/upload`);
    return job && kinds.includes(job.status) ? job : null;
  });
}

/* ── Reine Funktionen ─────────────────────────────────────────────────────── */

test("QR-Code: feste Muster, Größen je Version, Adresse zu lang", () => {
  const hash = (m) => createHash("sha256").update(m.map((r) => r.map(Number).join("")).join("\n")).digest("hex").slice(0, 16);
  const short = qrMatrix("https://rundgang.example.de/r/k7f2q9");
  assert.equal(short.length, 29); // Version 3
  assert.equal(qrMatrix("A").length, 21);
  assert.equal(qrMatrix("x".repeat(400)).length, 77); // Version 15, mit Versionsfeld
  assert.equal(hash(short), "c291a8c3cf5216e9");
  assert.equal(hash(qrMatrix("https://rundgang.example.de/r/0b1e2c3d-4f5a-4b6c-8d7e-9f0a1b2c3d4e?embed=1")), "1a6037d8be9d6261");
  assert.throws(() => qrMatrix("x".repeat(5000)), /zu lang/);
  assert.match(qrSvg(short), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37"/);
});

test("Einbettungscode: Größen, Tippen zum Starten, Titel ohne Einschleusen", () => {
  const code = embedCode("https://rundgang.example.de/r/abc", 'Wohnung "EG" <b>', "auto", true);
  assert.match(code, /src="https:\/\/rundgang\.example\.de\/r\/abc\?embed=1"/);
  assert.match(code, /aspect-ratio:16\/9;max-height:85vh;min-height:320px/);
  assert.match(code, /title="360°-Rundgang Wohnung &quot;EG&quot; &lt;b>"/);
  assert.doesNotMatch(embedCode("https://x.test/r/a", "T", "window", false), /embed=1/);
  assert.match(embedCode("https://x.test/r/a", "T", "window", false), /height:85dvh/);
  assert.match(embedCode("https://x.test/r/a", "T", "fixed"), /height:600px/);
});

test("Ordnername und Pfade: nichts führt aus dem Zielordner", () => {
  assert.equal(slugOf("EG links · Beispielstraße 5"), "eg-links-beispielstrasse-5");
  assert.equal(slugOf("../../etc"), "etc");
  assert.equal(slugOf("!!!"), "rundgang");
  for (const bad of ["../x", "a/../../b", "/etc/passwd", "a//b", "a\\b", "a/./b", "..", "a\nb", "a%2f", "", "a/"])
    assert.throws(() => safeRelative(bad), /Ungültiger Pfad/, bad);
  assert.equal(safeRelative("eg-links/bilder/ab.jpg"), "eg-links/bilder/ab.jpg");
  assert.equal(safeRelative("eg-links/.htaccess"), "eg-links/.htaccess");
  assert.equal(normalizeDir("/var//www/rundgaenge/"), "/var/www/rundgaenge");
  for (const bad of ["relativ/ordner", "/var/../etc", "/var/w\nww", "", "/a\\b"]) assert.throws(() => normalizeDir(bad), /Zielordner/, bad);
});

test("Ziele: Eingaben werden geprüft, Zugangsdaten nur über https", () => {
  const sftp = { type: "SFTP", name: "A", host: "web.example.test", user: "u", dir: "/w", publicUrl: "https://x.test/w" };
  assert.equal(cleanTarget(sftp).port, 22);
  assert.equal(cleanTarget(sftp).auth, "password");
  assert.equal(cleanTarget({ ...sftp, auth: "key" }).auth, "key");
  assert.throws(() => cleanTarget({ ...sftp, type: "FTP" }), /Unbekannter Zieltyp/);
  assert.throws(() => cleanTarget({ ...sftp, host: "https://x.test" }), /Host/);
  assert.throws(() => cleanTarget({ ...sftp, host: "a b" }), /Host/);
  assert.throws(() => cleanTarget({ ...sftp, port: 70000 }), /Port/);
  assert.throws(() => cleanTarget({ ...sftp, user: "a\r\nDELE x" }), /Benutzer/);
  assert.throws(() => cleanTarget({ ...sftp, dir: "/w/../etc" }), /Zielordner/);
  assert.throws(() => cleanTarget({ ...sftp, publicUrl: "ftp://x.test" }), /Öffentliche Adresse/);
  assert.throws(() => cleanTarget({ ...sftp, publicUrl: "https://u:p@x.test/" }), /Öffentliche Adresse/);
  const s3 = { type: "S3", name: "B", host: "https://s3.example.test", dir: "bucket/praefix", user: "k", publicUrl: "https://x.test" };
  assert.equal(cleanTarget(s3).region, "us-east-1");
  assert.throws(() => cleanTarget({ ...s3, host: "http://s3.example.test" }), /https/);
  assert.equal(cleanTarget({ ...s3, host: "http://127.0.0.1:9000" }).host, "http://127.0.0.1:9000");
  assert.throws(() => cleanTarget({ ...s3, dir: "bucket/../x" }), /Bucket/);
  assert.throws(() => cleanTarget({ type: "WebDAV", name: "C", host: "http://dav.example.test", user: "u", publicUrl: "https://x.test" }), /https/);
});

test("Einbettungs-Domains: nur reine Ursprünge, kein Einschleusen in den Header", () => {
  assert.deepEqual(parseOrigins(["https://www.kunde.test/", "https://www.kunde.test", " http://localhost:8080 "]), ["https://www.kunde.test", "http://localhost:8080"]);
  for (const bad of ["https://a.test; script-src *", "https://a.test/pfad", "javascript:alert(1)", "*", "https://*.a.test", "https://a.test\nX: y", "'self'", "https://a.test 'unsafe-inline'", 7])
    assert.throws(() => parseOrigins([bad]), Error, String(bad));
  assert.throws(() => parseOrigins("https://a.test"), /Liste/);
  assert.throws(() => parseOrigins(Array.from({ length: 51 }, (_, i) => `https://a${i}.test`)), /Liste/);
});

test("S3-Signatur entspricht dem Beispiel aus der AWS-Dokumentation", () => {
  const authorization = signS3({
    method: "GET",
    pathname: "/test.txt",
    headers: {
      host: "examplebucket.s3.amazonaws.com",
      range: "bytes=0-9",
      "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "x-amz-date": "20130524T000000Z",
    },
    accessKey: "AKIAIOSFODNN7EXAMPLE",
    secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
  });
  assert.match(authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  assert.match(authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date/);
});

test("Dienstschlüssel im OpenSSH-Format, ssh2 liest ihn; Fehlertexte werden bereinigt", async (t) => {
  const { publicKey, privateKey } = generateSshKey();
  assert.match(publicKey, /^ssh-ed25519 [A-Za-z0-9+/=]+ rundgaenge@helios$/);
  assert.match(privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
  assert.equal(scrub("Antwort: " + SECRET + " abgelehnt", SECRET), "Antwort: *** abgelehnt");
  let ssh2;
  try {
    ssh2 = (await import("ssh2")).default;
  } catch {
    return t.skip("ssh2 ist nicht installiert");
  }
  const parsed = ssh2.utils.parseKey(privateKey);
  assert.equal(parsed.type, "ssh-ed25519");
  assert.equal(parsed.getPublicSSH().toString("base64"), publicKey.split(" ")[1]);
});

test("Entwurfsfelder: distribution und export speicherbar und geprüft, nie öffentlich", () => {
  const p = {
    title: "T",
    settings: {},
    scenes: [],
    distribution: { targetId: "t1", slug: "eg-links", autoUpdate: true, removeOnUnpublish: false },
    export: { enquiry: "mail", mail: "a@example.test" },
  };
  assert.deepEqual(draftPayload(p).distribution, p.distribution);
  assert.deepEqual(draftPayload(p).export, p.export);
  assert.doesNotThrow(() => validate(p));
  assert.equal(publicView(p).distribution, undefined);
  assert.equal(publicView(p).export, undefined);
  for (const bad of [{ slug: "../x" }, { slug: "A b" }, { autoUpdate: "ja" }, { targetId: 5 }])
    assert.throws(() => validate({ ...p, distribution: bad }), Error, JSON.stringify(bad));
  for (const bad of [{ enquiry: "fax" }, { mail: "kein-mail" }, { mail: "a@b.test?bcc=x@y.test" }])
    assert.throws(() => validate({ ...p, export: bad }), Error, JSON.stringify(bad));
  // Ein Vorschaubild im Stand zählt nicht als Änderung.
  const q = { title: "T", settings: {}, scenes: [] };
  q.published = { ...publicSnapshot(q), poster: "/bilder/x.jpg", publishedAt: "2026-11-06T00:00:00.000Z" };
  assert.equal(draftChanged(q), false);
});

test("Docker-Image enthält Verteilung, Lockfile und nur Laufzeitpakete", async () => {
  const dockerfile = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  for (const file of ["netguard.mjs", "export.mjs", "transfer.mjs", "targets.mjs", "distribution.mjs", "package-lock.json", "THREE-LICENSE.txt"])
    assert.match(dockerfile, new RegExp("COPY [^\\n]*" + file.replace(".", "\\.")), file);
  assert.match(dockerfile, /npm ci --omit=dev/);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.dependencies.ssh2, /^\d+\.\d+\.\d+$/, "feste Version");
  const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
  assert.equal(lock.packages["node_modules/ssh2"].version, pkg.dependencies.ssh2);
});

test("Viewer-Bundle ist vollständig: Jeder Import liegt in der Liste", async () => {
  for (const name of VIEWER_MODULES) {
    const source = await readFile(new URL("../public/" + name, import.meta.url), "utf8");
    for (const m of source.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g))
      assert.ok(VIEWER_MODULES.includes(m[1]), `${name} lädt ${m[1]}`);
    assert.doesNotMatch(source, /(from|import)\s*\(?["']https?:/, name + " lädt nichts von außen");
  }
});

test(".htaccess: strenge CSP, Einbetten und Formular nur wie eingestellt", () => {
  const off = htaccess({ mode: "off" });
  assert.match(off, /default-src 'self'/);
  assert.match(off, /script-src 'self'/);
  assert.match(off, /connect-src 'self';/);
  assert.match(off, /frame-ancestors 'self'"/);
  assert.doesNotMatch(off, /unsafe/);
  const on = htaccess({ mode: "service", endpoint: "https://rundgang.example.test/api/public/x/enquiries" }, ["https://www.kunde.test"]);
  assert.match(on, /connect-src 'self' https:\/\/rundgang\.example\.test;/);
  assert.match(on, /frame-ancestors 'self' https:\/\/www\.kunde\.test"/);
});

test("ZIP-Schreiber: Einträge, Umlaute, Prüfsummen", async () => {
  const parts = [];
  const data = Buffer.from("Hallo Rundgang");
  await writeZip([{ path: "a.txt", data, size: data.length }, { path: "bilder/ü.jpg", data: jpeg(1), size: 16 }], "ordner", async (c) => parts.push(Buffer.from(c)));
  const files = readZip(Buffer.concat(parts));
  assert.deepEqual([...files.keys()], ["ordner/a.txt", "ordner/bilder/ü.jpg"]);
  assert.equal(files.get("ordner/a.txt").toString(), "Hallo Rundgang");
  assert.deepEqual(files.get("ordner/bilder/ü.jpg"), jpeg(1));
});

/* ── Dienst ───────────────────────────────────────────────────────────────── */

test("Export enthält nur den veröffentlichten Stand: keine Entwürfe, Anfragen, internen IDs, Zugangsdaten", async () => {
  const s = await setup();
  try {
    const { project, images } = await s.tour({ export: { enquiry: "mail", mail: "anfragen@kunde.test" }, distribution: { slug: "eg-links" } });
    await addTarget(s, { type: "WebDAV", name: "D", host: "http://127.0.0.1:9", user: "dav-benutzer", secret: SECRET, publicUrl: "https://x.test" });
    await s.ok(`projects/${project.id}`, "PUT", { ...project, enquiries: undefined, export: { enquiry: "mail", mail: "anfragen@kunde.test" }, distribution: { slug: "eg-links" } });
    const enquiry = await fetch(s.open + `/api/public/${project.publicId}/enquiries`, {
      method: "POST",
      body: JSON.stringify({ name: "Anna Anfrage", email: "anna@example.test", message: "Vertrauliche Nachricht", consent: true }),
    });
    assert.equal(enquiry.status, 201);

    const r = await s.call(`projects/${project.id}/export?type=zip`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/zip");
    assert.equal(r.headers.get("content-disposition"), 'attachment; filename="eg-links.zip"');
    const files = readZip(Buffer.from(await r.arrayBuffer()));
    const names = [...files.keys()].map((n) => n.replace("eg-links/", ""));
    for (const name of ["index.html", "viewer.js", "pano.js", "three.module.js", "three.core.js", "style.css", "tour.json", ".htaccess", "LIESMICH.txt", "THREE-LICENSE.txt", "favicon.svg"])
      assert.ok(names.includes(name), name);
    for (const name of ["app.js", "ai-ui.js", "help-ui.js", "share-ui.js", "index.mjs"]) assert.ok(!names.includes(name), name);
    assert.ok(names.some((n) => n.startsWith("fonts/") && n.endsWith(".woff2")));
    const pictures = names.filter((n) => n.startsWith("bilder/")).sort();
    assert.deepEqual(pictures, [images.a, images.b, images.plan, images.thumb].map((ref) => "bilder/" + path.basename(ref)).sort(), "Vorschaubild ja, Entwurfsbild nein");

    const text = [...files.entries()].filter(([n]) => /(tour\.json|index\.html|\.htaccess|LIESMICH\.txt)$/.test(n)).map(([, b]) => b.toString("latin1")).join("\n");
    for (const forbidden of [project.id, project.publicId, "objekt-intern-7", "einheit-intern-9", "szene-intern-1", "raum-intern-1", "geschoss-intern-1", "hs-intern-1", "Geheimer Entwurfstitel", "Entwurfsraum", "Interne Notiz", "Anna Anfrage", "Vertrauliche Nachricht", "dav-benutzer", SECRET, "20 m²", "planSource"])
      assert.ok(!text.includes(forbidden), forbidden);

    const tour = JSON.parse(files.get("eg-links/tour.json"));
    assert.equal(tour.title, "Musterwohnung </script> EG");
    assert.equal(tour.settings.look, "graphit");
    assert.equal(tour.settings.font, "manrope");
    assert.equal(tour.scenes[0].hotspots[0].target, tour.scenes[1].id);
    assert.equal(tour.scenes[0].floorId, tour.floors[0].id);
    assert.match(tour.scenes[0].image, /^bilder\/[0-9a-f]{64}\.jpg$/);
    assert.equal(tour.settings.enquiriesEnabled, false, "E-Mail-Link statt Formular");
    assert.match(tour.enquiry.mailto, /^mailto:anfragen@kunde\.test\?subject=/);
    assert.equal(tour.enquiry.endpoint, undefined);
    assert.match(files.get("eg-links/index.html").toString(), /Musterwohnung &lt;\/script&gt; EG/);
    assert.doesNotMatch(files.get("eg-links/style.css").toString(), /url\("\/fonts/);

    const html = await s.call(`projects/${project.id}/export?type=html`);
    assert.equal(html.headers.get("content-disposition"), 'attachment; filename="eg-links.html"');
    const single = await html.text();
    assert.match(single, /<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;/);
    assert.doesNotMatch(single, /unsafe-inline/);
    assert.equal(single.match(/<\/script>/g).length, 3 + 4 + 0, "Daten, Import-Map, Start und vier Bilder");
    assert.ok(!single.includes("Geheimer Entwurfstitel") && !single.includes(project.id));
    assert.ok(single.includes(jpeg(4).toString("base64")));
    assert.ok(!single.includes(jpeg(5).toString("base64")), "Entwurfsbild fehlt");
    assert.ok(!single.replace(/\\u003c/g, "").includes("EG</script>"), "Titel bricht den Block nicht auf");
  } finally {
    await s.stop();
  }
});

test("Export: nur hinter Anmeldung, nur veröffentlicht, Formular nach Einstellung", async () => {
  const s = await setup();
  try {
    const { project } = await s.tour({ export: { enquiry: "service" } });
    const draft = await s.ok("projects", "POST", {});
    assert.equal((await s.call(`projects/${draft.id}/export?type=zip`)).status, 409);
    assert.equal((await s.call(`projects/${project.id}/export?type=rar`)).status, 400);
    assert.equal((await fetch(s.admin + `/api/projects/${project.id}/export?type=zip`)).status, 401);
    assert.equal((await fetch(s.open + `/api/projects/${project.id}/export?type=zip`)).status, 404);
    let files = readZip(Buffer.from(await (await s.call(`projects/${project.id}/export`)).arrayBuffer()));
    const name = [...files.keys()].find((n) => n.endsWith("/tour.json"));
    const tour = JSON.parse(files.get(name));
    assert.equal(tour.enquiry.endpoint, `https://rundgang.example.test/api/public/${project.publicId}/enquiries`);
    assert.equal(tour.settings.enquiriesEnabled, true);
    assert.match(files.get(name.replace("tour.json", ".htaccess")).toString(), /connect-src 'self' https:\/\/rundgang\.example\.test/);
    // Einzelne Datei hat keinen Ursprung: kein Formular.
    const single = await (await s.call(`projects/${project.id}/export?type=html`)).text();
    assert.ok(!single.includes("/enquiries"));
    await s.ok("projects/" + project.id, "PUT", { ...project, enquiries: undefined, export: { enquiry: "off" } });
    files = readZip(Buffer.from(await (await s.call(`projects/${project.id}/export`)).arrayBuffer()));
    const off = JSON.parse(files.get(name));
    assert.equal(off.settings.enquiriesEnabled, false);
    assert.equal(off.enquiry, undefined);
  } finally {
    await s.stop();
  }
});

test("frame-ancestors: streng bis zum Eintrag, nur öffentlicher Port, sofort wirksam und neustartfest", async () => {
  let s = await setup({ EMBED_ORIGINS: "https://fest.example.test" });
  const dir = s.dir;
  const csp = async (base, route) => (await fetch(base + route)).headers.get("content-security-policy");
  try {
    const { project } = await s.tour();
    const route = "/r/" + project.publicId;
    assert.match(await csp(s.open, route), /frame-ancestors 'self' https:\/\/fest\.example\.test(;|$)/);
    assert.match(await csp(s.admin, "/login"), /frame-ancestors 'self'(;|$)/);
    assert.equal((await s.call("settings/embed", "PUT", { allowedOrigins: ["https://a.test; script-src *"] })).status, 400);
    assert.equal((await fetch(s.admin + "/api/settings/embed", { method: "PUT", body: "{}" })).status, 401);
    assert.equal((await fetch(s.open + "/api/settings/embed", { method: "PUT", body: "{}" })).status, 404);
    const noCsrf = { ...s.headers };
    delete noCsrf["X-CSRF-Token"];
    assert.equal((await fetch(s.admin + "/api/settings/embed", { method: "PUT", headers: noCsrf, body: "{}" })).status, 403);
    await s.ok("settings/embed", "PUT", { allowedOrigins: ["https://www.kunde.test/"] });
    assert.match(await csp(s.open, route), /frame-ancestors 'self' https:\/\/fest\.example\.test https:\/\/www\.kunde\.test(;|$)/);
    const admin = await csp(s.admin, "/login");
    assert.doesNotMatch(admin, /kunde/);
    const info = await s.ok("distribution");
    assert.deepEqual(info.embed, { allowedOrigins: ["https://www.kunde.test"], fixedOrigins: ["https://fest.example.test"] });
    await s.stop();
    s = await setup({ DATA_DIR: dir });
    assert.match(await csp(s.open, route), /frame-ancestors 'self' https:\/\/www\.kunde\.test(;|$)/);
    const stored = JSON.parse(await readFile(path.join(dir, "settings.json"), "utf8"));
    assert.deepEqual(stored.embed.allowedOrigins, ["https://www.kunde.test"]);
  } finally {
    await s.stop();
  }
});

test("Öffentliche Adresse: PUBLIC_ORIGIN zählt, ohne Angabe wird es ausdrücklich gesagt", async () => {
  let s = await setup();
  try {
    let info = await s.ok("distribution");
    assert.equal(info.publicBase, "https://rundgang.example.test");
    assert.equal(info.configured, true);
    await s.stop();
    s = await setup({ PUBLIC_ORIGIN: undefined });
    info = await s.ok("distribution");
    assert.equal(info.publicBase, s.open);
    assert.equal(info.configured, false);
    const { project } = await s.tour({ export: { enquiry: "service" } });
    const files = readZip(Buffer.from(await (await s.call(`projects/${project.id}/export`)).arrayBuffer()));
    const tour = JSON.parse([...files].find(([n]) => n.endsWith("tour.json"))[1]);
    assert.equal(tour.enquiry, undefined, "Ohne bekannte Adresse kein Formular an den Dienst");
  } finally {
    await s.stop();
  }
});

test("Anfrage aus einem Paket: CORS nur für eingetragene Domains und bei „An diesen Dienst“", async () => {
  const s = await setup();
  try {
    const { project } = await s.tour({ export: { enquiry: "service" } });
    await s.ok("settings/embed", "PUT", { allowedOrigins: ["https://www.kunde.test"] });
    const route = s.open + `/api/public/${project.publicId}/enquiries`;
    const value = JSON.stringify({ name: "Anna", email: "a@example.test", message: "Hallo", consent: true });
    const preflight = await fetch(route, { method: "OPTIONS", headers: { Origin: "https://www.kunde.test", "Access-Control-Request-Method": "POST" } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://www.kunde.test");
    const sent = await fetch(route, { method: "POST", headers: { Origin: "https://www.kunde.test", "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" }, body: value });
    assert.equal(sent.status, 201);
    assert.equal(sent.headers.get("access-control-allow-origin"), "https://www.kunde.test");
    const foreign = await fetch(route, { method: "POST", headers: { Origin: "https://boese.test", "Content-Type": "application/json" }, body: value });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
    await s.ok("projects/" + project.id, "PUT", { ...project, enquiries: undefined, export: { enquiry: "off" } });
    assert.equal((await fetch(route, { method: "POST", headers: { Origin: "https://www.kunde.test" }, body: value })).status, 403);
  } finally {
    await s.stop();
  }
});

test("Vorschaubild: eigener Weg nur im veröffentlichten Stand, /bilder/ bleibt privat", async () => {
  const s = await setup();
  try {
    const { project, images } = await s.tour();
    assert.equal(project.published.poster, images.thumb);
    const poster = await fetch(s.open + `/api/public/${project.publicId}/poster`);
    assert.equal(poster.status, 200);
    assert.deepEqual(Buffer.from(await poster.arrayBuffer()), jpeg(3));
    assert.equal((await fetch(s.open + images.thumb)).status, 404);
    await s.ok(`projects/${project.id}/unpublish`, "POST", {});
    assert.equal((await fetch(s.open + `/api/public/${project.publicId}/poster`)).status, 404);
  } finally {
    await s.stop();
  }
});

test("Ziele: nur hinter Anmeldung und CSRF, Geheimnisse nie im Klartext, nie an den Browser, nie im Protokoll", async () => {
  const s = await setup();
  const sim = await s3Sim({ secretKey: SECRET });
  try {
    assert.equal((await fetch(s.open + "/api/targets")).status, 404);
    assert.equal((await fetch(s.admin + "/api/targets")).status, 401);
    const noCsrf = { ...s.headers };
    delete noCsrf["X-CSRF-Token"];
    assert.equal((await fetch(s.admin + "/api/targets", { method: "POST", headers: noCsrf, body: "{}" })).status, 403);
    const t = await addTarget(s, { type: "S3", name: "Sim", host: sim.url, dir: "bucket/rundgaenge", user: "SIMKEY", region: "eu-sim", secret: SECRET, publicUrl: sim.url + "/bucket/rundgaenge" });
    assert.equal(t.hasSecret, true);
    assert.equal(t.secret, undefined);
    assert.equal(t.lastCheck, undefined);
    for (const body of [JSON.stringify(t), await (await s.call("targets")).text()]) assert.ok(!body.includes(SECRET) && !body.includes('"data"'));
    const onDisk = await readFile(path.join(s.dir, "settings.json"), "utf8");
    assert.ok(!onDisk.includes(SECRET));
    assert.match(onDisk, /aes-256-gcm/);
    const result = await s.ok(`targets/${t.id}/test`, "POST");
    assert.equal(result.status, "ok", result.message);
    assert.equal(sim.seen.rejected, 0);
    assert.equal(sim.seen.puts.length, 1);
    assert.equal(sim.seen.deletes.length, 1);
    assert.equal(sim.files.size, 0, "Testdatei ist wieder weg");
    assert.ok(result.target.lastCheck.ok);
    // Ändern ohne Passwort behält es und den Prüfstand; anderer Server verlangt es neu.
    const same = await s.ok("targets/" + t.id, "POST", { ...t, name: "Neu" });
    assert.ok(same.lastCheck.ok);
    const moved = await s.call("targets/" + t.id, "POST", { ...t, host: "http://127.0.0.1:9" });
    assert.equal(moved.status, 400);
    assert.match((await moved.json()).error, /Passwort oder Schlüssel/);
    const changed = await s.ok("targets/" + t.id, "POST", { ...t, dir: "bucket/anderswo" });
    assert.equal(changed.lastCheck, undefined, "Andere Felder verlangen einen neuen Test");
    assert.ok(!JSON.stringify(s.server.logs).includes(SECRET));
    assert.equal((await s.call("targets/" + t.id, "DELETE")).status, 200);
    assert.deepEqual(await s.ok("targets"), []);
  } finally {
    await sim.close();
    await s.stop();
  }
});

test("Ohne SECRET_KEY keine Ziele: Der Dienst sagt das, statt Klartext zu speichern", async () => {
  const dir = await temp();
  const server = await startServer({ DATA_DIR: dir, NODE_ENV: "development", SECRET_KEY: "", EDITOR_PASSWORD: "" });
  try {
    const base = server.base("combined");
    const r = await fetch(base + "/api/targets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "WebDAV", name: "D", host: "http://127.0.0.1:9", user: "u", secret: SECRET, publicUrl: "https://x.test" }) });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /SECRET_KEY/);
    assert.equal((await (await fetch(base + "/api/distribution")).json()).targetsAvailable, false);
    assert.ok(!(await readdir(dir)).includes("settings.json"));
  } finally {
    await server.stop();
  }
});

test("Upload S3: nur Geändertes, Verwaistes weg, automatisch nach dem Veröffentlichen, Löschen beim Zurücknehmen", async () => {
  const s = await setup();
  const sim = await s3Sim({ secretKey: SECRET });
  try {
    const { project, images } = await s.tour();
    const t = await addTarget(s, { type: "S3", name: "Sim", host: sim.url, dir: "bucket/rundgaenge", user: "SIMKEY", region: "eu-sim", secret: SECRET, publicUrl: sim.url + "/bucket/rundgaenge" });
    const distribution = { targetId: t.id, slug: "eg-links", autoUpdate: true, removeOnUnpublish: true };
    const draft = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...draft, distribution });
    assert.equal((await s.call(`projects/${project.id}/upload`, "POST", {})).status, 409, "Ziel ungeprüft");
    assert.equal((await s.ok(`targets/${t.id}/test`, "POST")).status, "ok");

    const started = await s.call(`projects/${project.id}/upload`, "POST", {});
    assert.equal(started.status, 202);
    let done = await job(s, project.id);
    assert.equal(done.status, "done", JSON.stringify(done.log.at(-1)));
    assert.equal(sim.seen.rejected, 0);
    const key = (name) => "bucket/rundgaenge/eg-links/" + name;
    assert.equal(sim.files.get(key("index.html")).type, "text/html; charset=utf-8");
    assert.ok(sim.files.has(key(".htaccess")));
    assert.ok(sim.files.has(key("bilder/" + path.basename(images.a))));
    assert.ok(sim.seen.puts.indexOf(key("bilder/" + path.basename(images.a))) < sim.seen.puts.indexOf(key("tour.json")), "Bilder vor tour.json");
    assert.equal(sim.seen.puts.at(-1), key("index.html"));
    assert.ok(!JSON.stringify(done).includes(SECRET));
    assert.ok(!(await readFile(path.join(s.dir, "uploads.json"), "utf8")).includes(SECRET), "Auftragsdatei ohne Geheimnis");

    let saved = await s.ok("projects/" + project.id);
    assert.equal(saved.distribution.lastUpload.status, "done");
    assert.equal(saved.distribution.lastUpload.url, `${sim.url}/bucket/rundgaenge/eg-links/`);
    // Das Speichern im Editor überschreibt das Ergebnis nicht, auch nicht mit Werten des Clients.
    await s.ok("projects/" + project.id, "PUT", { ...saved, enquiries: undefined, distribution: { ...distribution, lastUpload: { status: "gefälscht" } } });
    assert.equal((await s.ok("projects/" + project.id)).distribution.lastUpload.status, "done");

    // Zweiter Lauf ohne Änderung: nichts wird übertragen.
    sim.seen.puts.length = 0;
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    done = await until(async () => {
      const { job } = await s.ok(`projects/${project.id}/upload`);
      return job.id !== started.id && job.status === "done" && job.log.some((l) => l.text.startsWith("0 von")) ? job : null;
    });
    assert.equal(sim.seen.puts.length, 0);

    // Veröffentlichen mit anderem Bild: Upload startet von selbst, altes Bild verschwindet.
    saved = await s.ok("projects/" + project.id);
    const scenes = saved.scenes.filter((x) => x.id !== "szene-entwurf").map((x, i) => (i === 1 ? { ...x, image: images.draft } : x));
    await s.ok("projects/" + project.id, "PUT", { ...saved, enquiries: undefined, scenes });
    sim.seen.deletes.length = 0;
    const published = await s.ok(`projects/${project.id}/publish`, "POST", {});
    assert.ok(published.job);
    await until(async () => (await s.ok(`projects/${project.id}/upload`)).job.id === published.job.id);
    done = await job(s, project.id);
    assert.equal(done.status, "done");
    assert.deepEqual(sim.seen.deletes, [key("bilder/" + path.basename(images.b))]);
    assert.ok(sim.files.has(key("bilder/" + path.basename(images.draft))));

    // Fremde Datei im Ordner bleibt beim Löschen stehen.
    sim.files.set(key("eigene-datei.txt"), { data: Buffer.from("fremd") });
    const removed = await s.ok(`projects/${project.id}/unpublish`, "POST", { removeFromTarget: true });
    assert.ok(removed.job);
    await until(async () => {
      const { job } = await s.ok(`projects/${project.id}/upload`);
      return job.id === removed.job.id && job.status === "done";
    });
    assert.deepEqual([...sim.files.keys()], [key("eigene-datei.txt")]);
    assert.equal((await s.ok("projects/" + project.id)).distribution.lastUpload.status, "removed");
  } finally {
    await sim.close();
    await s.stop();
  }
});

test("Upload: Weiterleitungen werden nicht verfolgt, Unterordner sind je Ziel eindeutig", async () => {
  const s = await setup();
  const sim = await s3Sim({ secretKey: SECRET });
  const trap = await s3Sim({ secretKey: SECRET });
  try {
    const { project } = await s.tour();
    const t = await addTarget(s, { type: "S3", name: "Sim", host: sim.url, dir: "bucket", user: "SIMKEY", region: "eu-sim", secret: SECRET, publicUrl: sim.url + "/bucket" });
    assert.equal((await s.ok(`targets/${t.id}/test`, "POST")).status, "ok");
    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: t.id, slug: "gleich" } });
    const other = await s.ok("projects", "POST", {});
    await s.ok(`projects/${other.id}`, "PUT", { ...other, title: "Zweiter", distribution: { targetId: t.id, slug: "gleich" }, scenes: [{ id: "a", name: "A", image: project.scenes[0].image, hotspots: [] }] });
    await s.ok(`projects/${other.id}/publish`, "POST", { upload: false });
    const clash = await s.call(`projects/${other.id}/upload`, "POST", {});
    assert.equal(clash.status, 409);
    assert.match((await clash.json()).error, /schon zu/);

    await s.ok(`projects/${other.id}`, "PUT", { ...(await s.ok("projects/" + other.id)), enquiries: undefined, distribution: { targetId: t.id, slug: "anders" } });
    sim.redirectTo(trap.url + "/bucket/x");
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    const failed = await job(s, project.id);
    assert.equal(failed.status, "error");
    assert.match(failed.error, /leitet weiter/);
    assert.equal(trap.seen.puts.length + trap.files.size, 0);
    const result = await s.ok(`targets/${t.id}/test`, "POST");
    assert.equal(result.status, "error");
    assert.match(result.message, /leitet weiter/);
    assert.equal(result.target.lastCheck.ok, false);
  } finally {
    await sim.close();
    await trap.close();
    await s.stop();
  }
});

test("Test: Öffentliche Adresse muss die Testdatei zeigen, Weiterleitung zählt als Fehler", async () => {
  const s = await setup();
  const dav = await davSim({ password: SECRET });
  try {
    const t = await addTarget(s, { type: "WebDAV", name: "Dav", host: dav.url + "/dav", user: "dav", secret: SECRET, publicUrl: dav.url + "/falsch" });
    let r = await s.ok(`targets/${t.id}/test`, "POST");
    assert.equal(r.status, "error");
    assert.match(r.message, /nicht abrufbar/);
    assert.equal(dav.files.size, 0, "Testdatei wird auch bei Fehlern gelöscht");
    await s.ok("targets/" + t.id, "POST", { ...t, publicUrl: dav.url + "/dav" });
    r = await s.ok(`targets/${t.id}/test`, "POST");
    assert.equal(r.status, "ok", r.message);
    const wrong = await s.ok("targets/" + t.id, "POST", { ...t, publicUrl: dav.url + "/dav", secret: "falsches-passwort" });
    r = await s.ok(`targets/${wrong.id}/test`, "POST");
    assert.equal(r.status, "error");
    assert.match(r.message, /Anmeldung abgelehnt/);
  } finally {
    await dav.close();
    await s.stop();
  }
});

test("Upload WebDAV: Ordner anlegen, Dateien schreiben, beim Löschen nur Dateien", async () => {
  const s = await setup();
  const dav = await davSim({ password: SECRET });
  try {
    const { project } = await s.tour();
    const t = await addTarget(s, { type: "WebDAV", name: "Dav", host: dav.url + "/dav", user: "dav", secret: SECRET, publicUrl: dav.url + "/dav" });
    assert.equal((await s.ok(`targets/${t.id}/test`, "POST")).status, "ok");
    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: t.id, slug: "eg" } });
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    const done = await job(s, project.id);
    assert.equal(done.status, "done", JSON.stringify(done.log.at(-1)));
    assert.ok(dav.files.has("eg/index.html") && dav.dirs.has("eg/bilder"));
    const r = await fetch(dav.url + "/dav/eg/tour.json");
    assert.equal((await r.json()).title, "Musterwohnung </script> EG");
    await s.ok(`projects/${project.id}/unpublish`, "POST", { removeFromTarget: true });
    await until(() => dav.files.size === 0);
    assert.ok(!dav.seen.deletes.includes("eg"), "DELETE auf den Ordner ist rekursiv und bleibt aus");
  } finally {
    await dav.close();
    await s.stop();
  }
});

test("Papierkorb nimmt die Kopie vom Webserver nur auf ausdrückliche Wahl", async () => {
  const s = await setup();
  const dav = await davSim({ password: SECRET });
  try {
    const { project } = await s.tour();
    const t = await addTarget(s, { type: "WebDAV", name: "Dav", host: dav.url + "/dav", user: "dav", secret: SECRET, publicUrl: dav.url + "/dav" });
    await s.ok(`targets/${t.id}/test`, "POST");
    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: t.id, slug: "eg", removeOnUnpublish: true } });
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    await job(s, project.id);
    assert.ok(dav.files.size > 0);
    await s.ok("projects/" + project.id, "DELETE", { removeFromTarget: true });
    await until(() => dav.files.size === 0);
  } finally {
    await dav.close();
    await s.stop();
  }
});

test("Abgebrochener Lauf: Nach dem Neustart steht er als abgebrochen im Protokoll", async () => {
  let s = await setup();
  const dir = s.dir;
  const key = (await import("../secrets.mjs")).generateSecretKey();
  await s.stop();
  s = await setup({ DATA_DIR: dir, SECRET_KEY: key });
  const sim = await s3Sim({ secretKey: SECRET, delay: 150 });
  try {
    const { project } = await s.tour();
    const t = await addTarget(s, { type: "S3", name: "Sim", host: sim.url, dir: "bucket", user: "SIMKEY", region: "eu-sim", secret: SECRET, publicUrl: sim.url + "/bucket" });
    assert.equal((await s.ok(`targets/${t.id}/test`, "POST")).status, "ok");
    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: t.id, slug: "eg" } });
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    await until(async () => {
      const { job } = await s.ok(`projects/${project.id}/upload`);
      return job.status === "running" && job.done >= 1;
    });
    s.server.proc.kill("SIGKILL");
    await new Promise((r) => s.server.proc.once("exit", r));
    s = await setup({ DATA_DIR: dir, SECRET_KEY: key });
    const { job: aborted, lastUpload } = await s.ok(`projects/${project.id}/upload`);
    assert.equal(aborted.status, "aborted");
    assert.match(aborted.log.at(-1).text, /abgebrochen/);
    assert.ok(aborted.finishedAt);
    assert.equal(lastUpload.status, "aborted");
    assert.ok(s.server.logs.some((l) => l.event === "upload_aborted"));
    // Der nächste Lauf holt alles nach.
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    const done = await until(async () => {
      const { job } = await s.ok(`projects/${project.id}/upload`);
      return job.id !== aborted.id && job.status === "done" ? job : null;
    }, 20000);
    assert.equal(done.status, "done");
    assert.ok(sim.files.has("bucket/eg/index.html"));
  } finally {
    await sim.close();
    await s.stop();
  }
});

test("FTPS: TLS mit Zertifikatsprüfung, Daten verschlüsselt, Sitzung wiederverwendet", async (t) => {
  const cert = testCertificate();
  if (!cert) return t.skip("openssl fehlt");
  const sim = await ftpsSim({ cert, user: "ftp-user", password: SECRET });
  const s = await setup({ NODE_EXTRA_CA_CERTS: cert.certFile });
  const untrusting = await setup();
  try {
    const { project } = await s.tour();
    const input = { type: "FTPS", name: "Ftp", host: "localhost", port: sim.port, user: "ftp-user", dir: "/web", secret: SECRET, publicUrl: sim.webUrl };
    const target = await addTarget(s, input);
    const result = await s.ok(`targets/${target.id}/test`, "POST");
    assert.equal(result.status, "ok", result.message);
    assert.ok(sim.seen.tlsData >= 1);
    assert.ok(sim.seen.commands.indexOf("AUTH TLS") < sim.seen.commands.indexOf("USER ftp-user"), "Erst TLS, dann Anmeldung");
    assert.ok(sim.seen.commands.includes("PROT P"));
    assert.equal(sim.files.size, 0);
    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: target.id, slug: "eg" } });
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    const done = await job(s, project.id);
    assert.equal(done.status, "done", JSON.stringify(done.log.at(-1)));
    assert.ok(sim.files.has("/web/eg/index.html") && sim.files.has("/web/eg/.htaccess"));
    assert.ok(sim.dirs.has("/web/eg/bilder"));
    await s.ok(`projects/${project.id}/unpublish`, "POST", { removeFromTarget: true });
    await until(() => sim.files.size === 0);
    assert.ok(!sim.dirs.has("/web/eg"));
    assert.ok(!JSON.stringify(s.server.logs).includes(SECRET));

    // Falsches Passwort, und ohne vertrauenswürdiges Zertifikat kommt es gar nicht erst zum Passwort.
    const wrong = await s.ok("targets/" + target.id, "POST", { ...input, secret: "falsch" });
    assert.match((await s.ok(`targets/${wrong.id}/test`, "POST")).message, /Anmeldung abgelehnt/);
    const before = sim.seen.commands.length;
    const blocked = await addTarget(untrusting, input);
    const refused = await untrusting.ok(`targets/${blocked.id}/test`, "POST");
    assert.equal(refused.status, "error");
    assert.match(refused.message, /Zertifikat/);
    assert.ok(!sim.seen.commands.slice(before).some((c) => /^(USER|PASS)/.test(c)));
  } finally {
    await sim.close();
    await s.stop();
    await untrusting.stop();
  }
});

test("SFTP: Fingerabdruck bestätigen, Änderung sperrt, Schlüssel und Passwort", async (t) => {
  const s = await setup();
  const { publicKey } = await s.ok("ssh-public-key");
  const sim = await sftpSim({ user: "rundgang", publicKey });
  if (!sim) {
    await s.stop();
    return t.skip("ssh2 ist nicht installiert");
  }
  try {
    assert.equal((await s.ok("ssh-public-key")).publicKey, publicKey, "Schlüssel bleibt gleich");
    assert.ok(!(await readFile(path.join(s.dir, "settings.json"), "utf8")).includes("BEGIN OPENSSH"));
    const { project } = await s.tour();
    const input = { type: "SFTP", name: "Sftp", host: "127.0.0.1", port: sim.port, user: "rundgang", dir: "/web/rundgaenge", auth: "key", publicUrl: sim.webUrl + "/rundgaenge" };
    const target = await addTarget(s, input);
    let r = await s.ok(`targets/${target.id}/test`, "POST");
    assert.equal(r.status, "fingerprint");
    assert.match(r.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
    assert.equal(sim.seen.authentications, 0, "Vor der Bestätigung keine Anmeldung");
    assert.equal(sim.files.size, 0);
    assert.equal(r.target.hostKeyFingerprint, undefined);
    assert.equal((await s.call(`targets/${target.id}/trust`, "POST", { fingerprint: "SHA256:gefaelscht" })).status, 409);
    const first = r.fingerprint;
    await s.ok(`targets/${target.id}/trust`, "POST", { fingerprint: first });
    r = await s.ok(`targets/${target.id}/test`, "POST");
    assert.equal(r.status, "ok", r.message);
    assert.equal(r.target.hostKeyFingerprint, first);
    assert.equal(sim.files.size, 0);

    const fresh = { ...(await s.ok("projects/" + project.id)), enquiries: undefined };
    await s.ok("projects/" + project.id, "PUT", { ...fresh, distribution: { targetId: target.id, slug: "eg" } });
    await s.ok(`projects/${project.id}/upload`, "POST", {});
    let done = await job(s, project.id);
    assert.equal(done.status, "done", JSON.stringify(done.log.at(-1)));
    assert.ok(sim.files.has("/web/rundgaenge/eg/index.html"));
    const count = sim.files.size;

    // Anderer Hostschlüssel: Upload bricht ohne Anmeldung ab, Bestätigung nur ausdrücklich.
    await sim.replaceHostKey();
    const logins = sim.seen.authentications;
    await s.ok(`projects/${project.id}/upload`, "POST", { force: true });
    done = await until(async () => {
      const { job } = await s.ok(`projects/${project.id}/upload`);
      return job.status === "error" ? job : null;
    });
    assert.match(done.error, /Fingerabdruck des Servers hat sich geändert/);
    assert.equal(sim.seen.authentications, logins);
    assert.equal(sim.files.size, count);
    r = await s.ok(`targets/${target.id}/test`, "POST");
    assert.equal(r.status, "fingerprint-changed");
    assert.notEqual(r.fingerprint, first);
    assert.equal(r.target.lastCheck, undefined, "Ohne bestätigten Schlüssel gilt das Ziel als ungeprüft");
    assert.equal((await s.call(`projects/${project.id}/upload`, "POST", {})).status, 409);
    assert.equal((await s.call(`targets/${target.id}/trust`, "POST", { fingerprint: r.fingerprint })).status, 409);
    await s.ok(`targets/${target.id}/trust`, "POST", { fingerprint: r.fingerprint, replace: true });
    assert.equal((await s.ok(`targets/${target.id}/test`, "POST")).status, "ok");

    // Ein anderer Host verliert die Bestätigung.
    const moved = await s.ok("targets/" + target.id, "POST", { ...input, host: "localhost" });
    assert.equal(moved.hostKeyFingerprint, undefined);
    assert.ok(!JSON.stringify(s.server.logs).includes("BEGIN OPENSSH"));
  } finally {
    await sim.close();
    await s.stop();
  }
});

test("SFTP mit Passwort: Falsche Anmeldung wird gemeldet", async (t) => {
  const s = await setup();
  const sim = await sftpSim({ user: "rundgang", password: SECRET });
  if (!sim) {
    await s.stop();
    return t.skip("ssh2 ist nicht installiert");
  }
  try {
    const input = { type: "SFTP", name: "Sftp", host: "127.0.0.1", port: sim.port, user: "rundgang", dir: "/web", auth: "password", secret: SECRET, publicUrl: sim.webUrl };
    const target = await addTarget(s, input);
    const { fingerprint } = await s.ok(`targets/${target.id}/test`, "POST");
    await s.ok(`targets/${target.id}/trust`, "POST", { fingerprint });
    assert.equal((await s.ok(`targets/${target.id}/test`, "POST")).status, "ok");
    await s.ok("targets/" + target.id, "POST", { ...input, secret: "falsch" });
    const r = await s.ok(`targets/${target.id}/test`, "POST");
    assert.equal(r.status, "error");
    assert.match(r.message, /Anmeldung abgelehnt/);
  } finally {
    await sim.close();
    await s.stop();
  }
});
