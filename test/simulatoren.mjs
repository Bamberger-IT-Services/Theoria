// Lokale Gegenstellen für die Tests: Nie ein echtes Ziel. Alle speichern in einer Map und
// liefern ihre Dateien zusätzlich über eine öffentliche Adresse aus, wie ein Webserver.
import { execFileSync } from "node:child_process";
import http from "node:http";
import { createHash } from "node:crypto";
import net from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { signS3 } from "../transfer.mjs";

const listen = (server, host = "127.0.0.1") =>
  new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)));
async function bodyOf(req) {
  const parts = [];
  for await (const c of req) parts.push(c);
  return Buffer.concat(parts);
}
const closing = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  });

/** S3-Simulator: prüft die Signatur, Pfad-Stil, Lesen ohne Anmeldung. delay bremst jeden PUT. */
export async function s3Sim({ accessKey = "SIMKEY", secretKey, region = "eu-sim", delay = 0 } = {}) {
  const files = new Map();
  const seen = { puts: [], deletes: [], rejected: 0 };
  let redirect = null;
  const server = http.createServer(async (req, res) => {
    const { pathname, search } = new URL(req.url, "http://x");
    const key = decodeURIComponent(pathname).replace(/^\//, "");
    const signedOk = () =>
      req.headers.authorization ===
      signS3({
        method: req.method,
        pathname,
        query: search.slice(1),
        headers: { host: req.headers.host, "x-amz-content-sha256": req.headers["x-amz-content-sha256"], "x-amz-date": req.headers["x-amz-date"] },
        accessKey,
        secretKey,
        region,
      });
    if (req.method === "GET" && search) {
      if (!signedOk()) return res.writeHead(403).end();
      if (seen.denyList) return res.writeHead(403).end();
      const prefix = key + "/" + new URLSearchParams(search).get("prefix");
      const hit = [...files.keys()].some((k) => k.startsWith(prefix));
      return res.writeHead(200).end(`<ListBucketResult>${hit ? "<Contents></Contents>" : ""}</ListBucketResult>`);
    }
    if (req.method === "HEAD") {
      if (!signedOk()) return res.writeHead(403).end();
      return res.writeHead(files.has(key) ? 200 : seen.denyList ? 403 : 404).end();
    }
    if (req.method === "GET") {
      if (!files.has(key)) return res.writeHead(404).end();
      return res.writeHead(200, { "Content-Type": files.get(key).type || "application/octet-stream" }).end(files.get(key).data);
    }
    const payload = await bodyOf(req);
    if (redirect) return res.writeHead(307, { Location: redirect }).end();
    const headers = {
      host: req.headers.host,
      "x-amz-content-sha256": req.headers["x-amz-content-sha256"],
      "x-amz-date": req.headers["x-amz-date"],
    };
    const expected = signS3({ method: req.method, pathname, headers, accessKey, secretKey, region });
    const hash = createHash("sha256").update(payload).digest("hex");
    if (req.headers.authorization !== expected || hash !== headers["x-amz-content-sha256"]) {
      seen.rejected++;
      return res.writeHead(403).end();
    }
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (req.method === "PUT") {
      files.set(key, { data: payload, type: req.headers["content-type"] });
      seen.puts.push(key);
      return res.writeHead(200).end();
    }
    if (req.method === "DELETE") {
      files.delete(key);
      seen.deletes.push(key);
      return res.writeHead(204).end();
    }
    res.writeHead(405).end();
  });
  const port = await listen(server);
  return {
    port,
    url: "http://127.0.0.1:" + port,
    files,
    seen,
    redirectTo: (location) => (redirect = location),
    close: () => closing(server),
  };
}

/** WebDAV-Simulator mit Basic-Anmeldung; öffentliche Dateien unter GET ohne Anmeldung. */
export async function davSim({ user = "dav", password }) {
  const files = new Map(),
    dirs = new Set([""]);
  const seen = { deletes: [] };
  const expected = "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
  const server = http.createServer(async (req, res) => {
    const key = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/dav\/?/, "").replace(/\/$/, "");
    if (req.method === "GET") return files.has(key) ? res.writeHead(200).end(files.get(key)) : res.writeHead(404).end();
    const payload = await bodyOf(req);
    if (req.headers.authorization !== expected) return res.writeHead(401).end();
    const parent = path.posix.dirname(key) === "." ? "" : path.posix.dirname(key);
    if (req.method === "PROPFIND") return res.writeHead(dirs.has(key) || files.has(key) ? 207 : 404).end();
    if (req.method === "MKCOL") {
      if (dirs.has(key)) return res.writeHead(405).end();
      if (!dirs.has(parent)) return res.writeHead(409).end();
      dirs.add(key);
      return res.writeHead(201).end();
    }
    if (req.method === "PUT") {
      if (!dirs.has(parent)) return res.writeHead(409).end();
      files.set(key, payload);
      return res.writeHead(201).end();
    }
    if (req.method === "DELETE") {
      seen.deletes.push(key);
      if (!files.delete(key)) return res.writeHead(404).end();
      return res.writeHead(204).end();
    }
    res.writeHead(405).end();
  });
  const port = await listen(server);
  return { port, url: "http://127.0.0.1:" + port, files, dirs, seen, close: () => closing(server) };
}

/** Selbst signiertes Zertifikat für localhost. Liefert null, wenn openssl fehlt. */
export function testCertificate() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "helios-tls-"));
  const key = path.join(dir, "key.pem"),
    cert = path.join(dir, "cert.pem");
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  } catch {
    return null;
  }
  return { keyFile: key, certFile: cert, key: readFileSync(key), cert: readFileSync(cert) };
}

/**
 * FTPS-Simulator mit explizitem TLS. Wie viele echte Server: ohne PROT P keine Daten,
 * Datenkanal erst nach dem STOR. Liefert Dateien über webUrl aus.
 */
export async function ftpsSim({ cert, user, password, root = "/web" }) {
  const files = new Map(),
    dirs = new Set(["/"]);
  const seen = { commands: [], tlsData: 0, resumed: 0 };
  const locked = new Set(); // DELE antwortet 550, die Datei bleibt
  const server = net.createServer((plain) => {
    let socket = plain,
      buffer = "",
      authed = false,
      prot = false,
      login = null,
      data = null;
    const say = (line) => socket.write(line + "\r\n");
    const handle = async (line) => {
      const [command, ...rest] = line.split(" ");
      const arg = rest.join(" ");
      seen.commands.push(command === "PASS" ? "PASS ***" : line);
      if (command === "AUTH") {
        say("234 TLS bereit");
        plain.removeAllListeners("data");
        socket = new tls.TLSSocket(plain, { isServer: true, key: cert.key, cert: cert.cert });
        socket.on("data", onData);
        socket.on("error", () => {});
        return;
      }
      if (command === "USER") return (login = arg), say("331 Passwort");
      if (command === "PASS") return arg === password && login === user ? ((authed = true), say("230 Angemeldet")) : say("530 Falsch");
      if (!authed) return say("530 Bitte anmelden");
      if (command === "PBSZ") return say("200 OK");
      if (command === "PROT") return (prot = arg === "P"), say("200 OK");
      if (command === "TYPE") return say("200 OK");
      if (command === "QUIT") return say("221 Tschüss"), socket.end();
      if (command === "MKD") {
        if (dirs.has(arg)) return say("550 Vorhanden");
        dirs.add(arg);
        return say(`257 "${arg}" angelegt`);
      }
      if (command === "DELE") {
        if (locked.has(arg)) return say("550 Keine Rechte");
        return files.delete(arg) ? say("250 Gelöscht") : say("550 Fehlt");
      }
      if (command === "SIZE") return files.has(arg) ? say("213 " + files.get(arg).length) : say("550 Fehlt");
      if (command === "CWD") return dirs.has(arg) ? say("250 OK") : say("550 Fehlt");
      if (command === "RMD") return dirs.delete(arg), say("250 Gelöscht");
      if (command === "EPSV") {
        if (!prot) return say("522 Bitte erst PROT P");
        const server = tls.createServer({ key: cert.key, cert: cert.cert });
        data = { server, socket: new Promise((resolve) => server.once("secureConnection", resolve)) };
        const port = await listen(server);
        return say(`229 Passiv (|||${port}|)`);
      }
      if (command === "STOR") {
        if (!data) return say("425 Erst EPSV");
        if (!dirs.has(path.posix.dirname(arg))) return say("553 Ordner fehlt");
        say("150 Bereit");
        const channel = await data.socket;
        seen.tlsData++;
        if (channel.isSessionReused()) seen.resumed++;
        const parts = [];
        for await (const c of channel) parts.push(c);
        files.set(arg, Buffer.concat(parts));
        data.server.close();
        data = null;
        return say("226 Fertig");
      }
      say("502 Unbekannt");
    };
    const onData = (chunk) => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        handle(line);
      }
    };
    plain.on("data", onData);
    plain.on("error", () => {});
    say("220 Simulator");
  });
  const port = await listen(server);
  const web = http.createServer((req, res) => {
    const file = path.posix.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    return files.has(file) ? res.writeHead(200).end(files.get(file)) : res.writeHead(404).end();
  });
  const webPort = await listen(web);
  return {
    port,
    webUrl: "http://127.0.0.1:" + webPort,
    root,
    files,
    dirs,
    seen,
    locked,
    async close() {
      server.close();
      await closing(web);
    },
  };
}

/** SFTP-Simulator auf ssh2.Server. Liefert null, wenn das Paket fehlt. */
export async function sftpSim({ user, password, publicKey, root = "/web" }) {
  let ssh2;
  try {
    ssh2 = (await import("ssh2")).default;
  } catch {
    return null;
  }
  const { Server, utils } = ssh2;
  const { OPEN_MODE, STATUS_CODE } = utils.sftp;
  const makeHostKey = () => utils.generateKeyPairSync("ed25519").private;
  const files = new Map(),
    dirs = new Set(["/"]);
  const seen = { authentications: 0 };
  const allowed = publicKey ? utils.parseKey(publicKey) : null;
  let server, web, hostKey = makeHostKey();
  function start(port = 0) {
    server = new Server({ hostKeys: [hostKey] }, (client) => {
      client.on("authentication", (ctx) => {
        seen.authentications++;
        if (ctx.username !== user) return ctx.reject();
        if (ctx.method === "password" && password && ctx.password === password) return ctx.accept();
        if (ctx.method === "publickey" && allowed && ctx.key.algo === allowed.type && ctx.key.data.equals(allowed.getPublicSSH())) {
          if (!ctx.signature) return ctx.accept();
          return allowed.verify(ctx.blob, ctx.signature, ctx.hashAlgo) ? ctx.accept() : ctx.reject();
        }
        ctx.reject(["password", "publickey"]);
      });
      client.on("error", () => {});
      client.on("ready", () => {
        client.on("session", (accept) => {
          accept().on("sftp", (acceptSftp) => {
            const sftp = acceptSftp();
            const handles = new Map();
            let next = 0;
            const handle = () => {
              const b = Buffer.alloc(4);
              b.writeUInt32BE(++next);
              return b;
            };
            sftp.on("OPEN", (id, filename, flags) => {
              if (!(flags & OPEN_MODE.WRITE) || !dirs.has(path.posix.dirname(filename))) return sftp.status(id, STATUS_CODE.FAILURE);
              const h = handle();
              handles.set(h.toString("hex"), { filename, parts: [] });
              sftp.handle(id, h);
            });
            sftp.on("WRITE", (id, h, offset, data) => {
              handles.get(h.toString("hex")).parts.push(Buffer.from(data));
              sftp.status(id, STATUS_CODE.OK);
            });
            sftp.on("CLOSE", (id, h) => {
              const open = handles.get(h.toString("hex"));
              files.set(open.filename, Buffer.concat(open.parts));
              handles.delete(h.toString("hex"));
              sftp.status(id, STATUS_CODE.OK);
            });
            sftp.on("FSTAT", (id) => sftp.attrs(id, { mode: 0o644, size: 0, uid: 0, gid: 0, atime: 0, mtime: 0 }));
            sftp.on("FSETSTAT", (id) => sftp.status(id, STATUS_CODE.OK));
            sftp.on("MKDIR", (id, dir) => {
              if (dirs.has(dir)) return sftp.status(id, STATUS_CODE.FAILURE);
              dirs.add(dir);
              sftp.status(id, STATUS_CODE.OK);
            });
            sftp.on("STAT", (id, name) =>
              dirs.has(name) || files.has(name)
                ? sftp.attrs(id, { mode: 0o40755, size: 0, uid: 0, gid: 0, atime: 0, mtime: 0 })
                : sftp.status(id, STATUS_CODE.NO_SUCH_FILE),
            );
            sftp.on("REMOVE", (id, name) => sftp.status(id, files.delete(name) ? STATUS_CODE.OK : STATUS_CODE.NO_SUCH_FILE));
            sftp.on("RMDIR", (id, name) => sftp.status(id, dirs.delete(name) ? STATUS_CODE.OK : STATUS_CODE.FAILURE));
          });
        });
      });
    });
    return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server.address().port)));
  }
  let port = await start();
  web = http.createServer((req, res) => {
    const file = path.posix.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    return files.has(file) ? res.writeHead(200).end(files.get(file)) : res.writeHead(404).end();
  });
  const webPort = await listen(web);
  return {
    get port() {
      return port;
    },
    webUrl: "http://127.0.0.1:" + webPort,
    root,
    files,
    dirs,
    seen,
    /** Neuer Hostschlüssel auf demselben Port: wie ein neu installierter oder fremder Server. */
    async replaceHostKey() {
      await new Promise((resolve) => server.close(resolve));
      hostKey = makeHostKey();
      port = await start(port);
    },
    async close() {
      server.close();
      await closing(web);
    },
  };
}
