// Schutz serverseitiger Abrufe von Nutzer-Adressen (KI-Server, Veröffentlichungsziele):
// Link-Local-Adressen sind tabu, dort liegen Metadaten-Dienste von Cloud-Servern.
// Geprüft wird die Adresse, mit der tatsächlich verbunden wird: checkedLookup steckt in
// der Verbindung selbst, damit ein Name zwischen Prüfung und Abruf nicht umziehen kann.
// Scheitert die Auflösung, scheitert der Abruf; ein Fehler wird nie als „sauber“ gewertet.
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

export const LINK_LOCAL_MESSAGE = "Link-Local-Adressen sind nicht erlaubt.";
const forbidden = () => Object.assign(Error(LINK_LOCAL_MESSAGE), { code: "LINK_LOCAL" });

const blocked = new BlockList();
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("fe80::", 10, "ipv6");
const bare = (host) => String(host).replace(/^\[|\]$/g, "").replace(/%.*$/, "").replace(/\.$/, "");

/** true für Link-Local, auch in IPv4-gemappten und ausgeschriebenen IPv6-Formen. */
export function linkLocal(address) {
  const ip = bare(address),
    family = isIP(ip);
  return family ? blocked.check(ip, family === 6 ? "ipv6" : "ipv4") : false;
}
/** Prüfung ohne Auflösung, für Eingaben und IP-Adressen (die laufen an lookup vorbei). */
export const forbiddenHost = (host) => linkLocal(host) || bare(host).toLowerCase() === "metadata.google.internal";

/** Löst einen Namen auf und prüft jede Adresse. Liefert [{ address, family }]. */
export async function resolveChecked(host, { lookup = dnsLookup } = {}) {
  if (forbiddenHost(host)) throw forbidden();
  const found = await lookup(bare(host), { all: true });
  if (!found.length) throw Object.assign(Error("Name nicht auflösbar."), { code: "ENOTFOUND" });
  if (found.some((entry) => linkLocal(entry.address))) throw forbidden();
  return found;
}

/** lookup für node:net, node:tls und node:http: Verbunden wird mit genau den geprüften Adressen. */
export function checkedLookup(lookup = dnsLookup) {
  return (hostname, options, callback) => {
    resolveChecked(hostname, { lookup }).then((found) => {
      if (options.all) return callback(null, found);
      const entry = found.find((f) => !options.family || f.family === options.family) || found[0];
      callback(null, entry.address, entry.family);
    }, callback);
  };
}

const NO_BODY = new Set([204, 205, 304]);
/**
 * Abruf mit der Form von fetch, aber über node:http: fetch kennt kein lookup. Folgt keinen
 * Weiterleitungen. Unterstützt method, headers, body (Buffer) und signal.
 */
export function guardedFetch(target, { method = "GET", headers = {}, body, signal } = {}, { lookup } = {}) {
  const url = new URL(target);
  if (forbiddenHost(url.hostname)) return Promise.reject(forbidden());
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).request(
      {
        protocol: url.protocol,
        hostname: bare(url.hostname),
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers,
        signal,
        agent: false,
        lookup: checkedLookup(lookup),
      },
      (response) => {
        const empty = NO_BODY.has(response.statusCode);
        if (empty) response.resume();
        resolve(new Response(empty ? null : Readable.toWeb(response), { status: response.statusCode }));
      },
    );
    request.on("error", (e) => reject(signal?.aborted ? signal.reason : e));
    request.end(body);
  });
}
