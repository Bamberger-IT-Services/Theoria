---
titel: Betrieb hinter Nginx Proxy Manager
app-hilfe-id: betrieb-proxy
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Betrieb hinter Nginx Proxy Manager

Wofür: Den Dienst sicher im Internet betreiben – Rundgänge öffentlich, Verwaltung nur aus Büro- oder VPN-Netz.

Begründung und Zielarchitektur: `design/UEBERGABE.md`, Abschnitt 8. Vorlagen: `deploy/`.

> **Umsetzungsstand (Phase 0):** Der Dienst startet zwei Listener: Port 3010 beantwortet nur Rundgänge (`/r/…`, `/api/public/…`, Viewer-Dateien, `/health`), Port 3011 Anmeldung, Editor und API. Anmeldung mit Sitzung, Sperre nach Fehlversuchen, CSRF-Schutz, Sicherheitsheader und `SECRET_KEY` sind eingebaut. Die frühere Pfad-Sperre im NPM entfällt.

## Zielbild

```
Internet ──HTTPS──▶ Nginx Proxy Manager (80/443, Let's Encrypt)
                     ├─ rundgang.example.de ───────────▶ rundgaenge:3010  öffentlich
                     └─ verwaltung.rundgang.example.de ─▶ rundgaenge:3011  nur Büro/VPN
Docker-Netzwerk "proxy" – keine Host-Ports; Notzugang 127.0.0.1:3511 per SSH-Tunnel
```

## Das brauchst du

- Docker und Docker Compose auf dem Server
- Nginx Proxy Manager (NPM) als Container
- Zwei DNS-Namen, z. B. `rundgang.example.de` (öffentlich) und `verwaltung.rundgang.example.de` (intern)
- Büro- oder VPN-Netz mit bekanntem Adressbereich

## Schritte

### 1. Konfiguration anlegen

```sh
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
openssl rand -base64 32   # Ergebnis als SECRET_KEY eintragen
openssl rand -hex 24      # Ergebnis als EDITOR_PASSWORD eintragen
```

In `deploy/.env` außerdem setzen:

| Wert | Beispiel | Wofür |
|---|---|---|
| `PUBLIC_ORIGIN` | `https://rundgang.example.de` | Öffentliche Adresse: Link, Einbettungscode und QR-Code zeigen hierhin, ebenso das Anfrageformular im Export. Auch Origin-Prüfung des Formulars. Bei mehreren Adressen gilt für Links die erste |
| `ADMIN_ORIGIN` | `https://verwaltung.rundgang.example.de` | Schreibende Anfragen der Verwaltung nur von hier |
| `EMBED_ORIGINS` | `https://www.ihre-domain.de https://helios.ihre-domain.de` | Diese Websites dürfen Rundgänge per iframe einbetten. Weitere trägt die Anwendung unter „Erlaubte Einbettungs-Domains“ ein |
| `HELIOS_ORIGIN` | `https://helios.ihre-domain.de` | Nur Helios darf die Verwaltung einbetten (leer = niemand) |
| `ALLOW_BASIC_AUTH` | `0` | `1` nur, wenn ein Server (z. B. Helios) die API per HTTP-Basic aufruft |
| `DOCS_URL` | `https://git.example.de/ORGANISATION/REPO/src/branch/main/docs` | Adresse von `docs/` auf Forgejo. Die Hilfe zeigt dann „Auf Forgejo öffnen“ (leer = kein Link) |

Adressen ohne Pfad und ohne `/` am Ende – sonst bricht der Start mit einer Meldung ab. Fehlt `SECRET_KEY` oder `EDITOR_PASSWORD`, startet der Dienst nicht (Meldung in `docker compose logs`).

**Umstieg von einer älteren Version:** Beim ersten Start mit `SECRET_KEY` werden die gespeicherten KI-Schlüssel von der alten Masterdatei (`/data/ai-master.key`) auf `SECRET_KEY` umgeschlüsselt (Protokollzeile `secrets_migrated`). Die alte Datei heißt danach `ai-master.key.migriert`; nach erfolgreicher Prüfung (KI-Einstellungen zeigen „Schlüssel gespeichert“) löschen.

### 2. Netzwerk und Dienst

1. Einmalig: `docker network create proxy`. Den NPM-Container in dieses Netzwerk aufnehmen (in seiner compose-Datei `networks: [proxy]` mit `external: true`) und neu starten.
2. Dienst starten:

   ```sh
   docker compose -f deploy/compose.proxy.yaml --env-file deploy/.env up -d --build
   docker exec <npm-container> wget -qO- http://rundgaenge:3010/health
   ```

   Erwartet: `{"status":"ok"}`.

### 3. DNS

Beide Namen als A/AAAA-Eintrag auf den Server. Noch sicherer: `verwaltung.…` nur im internen DNS anlegen – dann ist der Name von außen nicht einmal auflösbar.

### 4. Zugriffsliste im NPM

**Access Lists → Add**: Name „Büro und VPN“, Reiter *Access*: `allow 192.168.10.0/24` (Büronetz), `allow 10.8.0.0/24` (VPN), `deny all`. Keine Basic-Auth hier – die Anmeldung übernimmt der Dienst.

### 5. Proxy-Host öffentlich

**Hosts → Proxy Hosts → Add**

- Domain `rundgang.example.de`, Scheme `http`, Forward Hostname `rundgaenge`, Port `3010`
- „Block Common Exploits“ an, „Websockets Support“ aus, Access List „Publicly Accessible“
- Reiter *SSL*: neues Let's-Encrypt-Zertifikat, **Force SSL**, **HTTP/2**, **HSTS**
- Reiter *Advanced*: Inhalt von `deploy/npm-oeffentlich.conf` (nur Größenlimit; die Header setzt der Dienst)

### 6. Proxy-Host Verwaltung

- Domain `verwaltung.rundgang.example.de`, Forward `rundgaenge`, Port `3011`
- Access List **„Büro und VPN“**, SSL wie oben
- Reiter *Advanced*: Inhalt von `deploy/npm-verwaltung.conf`
- Einmalig in NPM `/data/nginx/custom/http_top.conf`: `limit_req_zone $binary_remote_addr zone=login:1m rate=10r/m;`

### 7. Helios

Helios bindet den Editor über die Verwaltungsadresse ein; dafür `HELIOS_ORIGIN` setzen. Das Sitzungs-Cookie (`SameSite=Strict`) funktioniert im eingebetteten Rahmen nur, wenn Helios und Verwaltung Subdomains derselben Domain sind. Ruft ein Helios-Server die API direkt auf (z. B. `http://rundgaenge:3011` im Netzwerk `proxy`), `ALLOW_BASIC_AUTH=1` setzen und Benutzer `helios` mit `EDITOR_PASSWORD` senden – oder per `POST /api/login` eine Sitzung holen und Cookie plus `X-CSRF-Token` mitsenden.

## Anmeldung

- `verwaltung.…` öffnen → Anmeldeseite, nur Passwort. Danach die Übersicht; „Abmelden“ oben rechts.
- Sitzung 8 Stunden, im Speicher des Dienstes: Nach einem Neustart (Update) neu anmelden.
- 5 falsche Passwörter von derselben IP → 15 Minuten Sperre, die Meldung nennt die Wartezeit. Grundlage ist die Client-IP aus `X-Forwarded-For` (nur mit `TRUST_PROXY=1`, und nur von Adressen aus `TRUSTED_PROXIES`, wenn gesetzt). IPv6-Adressen zählen je /64. Mehr als 60 Fehlversuche je Minute sperren die Anmeldung insgesamt für den Rest der Minute. Vorzeitig aufheben: Dienst neu starten.

## Prüfliste vor dem Livegang

| Prüfung | Befehl oder Weg | Erwartet |
|---|---|---|
| Kein Host-Port offen (außer Notzugang) | `docker compose ps; ss -tlnp` | Nur 127.0.0.1:3511 |
| Rundgang öffentlich erreichbar | `https://rundgang.example.de/r/<id>` | Besucheransicht lädt |
| Editor öffentlich gesperrt | `curl -I https://rundgang.example.de/` | 404 |
| API öffentlich gesperrt | `curl -I https://rundgang.example.de/api/projects` | 404 |
| Verwaltung von außen gesperrt | `verwaltung.…` aus dem Mobilfunknetz | 403 vom NPM |
| Verwaltung intern | `verwaltung.…` im Büro/VPN | Anmeldeseite, nach Anmeldung Übersicht |
| Öffentlicher Port kennt die Verwaltung nicht | `curl -I https://rundgang.example.de/app.js` und `/login` | 404 |
| Verwaltung nicht indexierbar | `curl -I https://verwaltung.…/login` | `X-Robots-Tag: noindex, nofollow`, CSP mit `frame-ancestors` = `HELIOS_ORIGIN` |
| Gesundheit ohne Details | `curl https://rundgang.example.de/health` | `{"status":"ok"}` |
| Protokoll | `docker compose -f deploy/compose.proxy.yaml logs rundgaenge` | JSON-Zeilen `login_success`, `login_failed`, `login_lockout`, `tour_published` … ohne Passwörter |
| HTTPS erzwungen | `curl -I http://rundgang.example.de` | 301 auf https, HSTS-Header |
| Header gesetzt | `curl -I https://rundgang.example.de/r/<id>` | Content-Security-Policy mit frame-ancestors |
| Einbetten nur auf erlaubten Domains | iframe auf fremder Seite | Wird blockiert |
| Sperre bei Fehlversuchen | 6 × falsches Passwort | Gesperrt, Meldung mit Wartezeit |
| Sicherung wiederherstellbar | Volume auf Testsystem zurückspielen | Rundgänge und Ziele vorhanden, Schlüssel lesbar |

## Notzugang ohne Proxy

```sh
ssh -L 3511:127.0.0.1:3511 benutzer@server
# dann im Browser: http://localhost:3511 (Anmeldeseite; Origin localhost ist für den Notzugang erlaubt)
```

## Sicherung

```sh
docker run --rm -v heliosrundgaenge_rundgaenge:/data:ro -v /srv/backup:/backup alpine \
  tar czf /backup/rundgaenge-$(date +%F).tgz -C /data .
find /srv/backup -name 'rundgaenge-*.tgz' -mtime +14 -delete
```

Täglich per cron. Die Sicherung muss das ganze Volume umfassen: `projects.json` enthält nur Verweise, die Bilder liegen unter `images/`, die Anfragen in `enquiries.json`, Einbettungs-Domains und Ziele in `settings.json`, Upload-Protokolle in `uploads.json`. `deploy/.env` mit `SECRET_KEY` **getrennt** sichern (z. B. Passwortmanager) – ohne ihn sind gespeicherte Schlüssel und Zugangsdaten nicht mehr lesbar. Wiederherstellung einmal je Quartal testen.

## Updates

```sh
git pull
docker compose -f deploy/compose.proxy.yaml --env-file deploy/.env up -d --build --pull always
docker compose -f deploy/compose.proxy.yaml ps   # Status „healthy“ abwarten
```

### Umzug der Daten beim ersten Start

Ältere Versionen speichern Bilder und Anfragen in `/data/projects.json`. Beim ersten Start legt der Dienst die Bilder unter `/data/images/` ab, die Anfragen in `/data/enquiries.json` und schreibt `projects.json` neu (Protokollzeile `data_migrated`).

- **Vorher:** das Volume sichern (siehe [Sicherung](#sicherung)) und freien Platz prüfen. Der Umzug braucht rund das 1,75-fache von `projects.json` zusätzlich, weil die Kopie der alten Datei erhalten bleibt und die Bilder dazukommen. `ls -l` im Volume zeigt die Größe.
- **Kopie:** Vor dem Umzug entsteht `projects.vor-umzug-<kennung>.json`. Der Dienst löscht sie nie. Prüfe nach dem Update einige Rundgänge und entferne sie dann von Hand; bis dahin liegen die Bilder doppelt im Volume.
- **Abbruch:** Fällt der Dienst mitten im Umzug aus, setzt der nächste Start neu an. Scheitert der Umzug, startet der Dienst nicht, die Meldung steht in `docker compose logs`, und `projects.json` bleibt, wie sie war. Die Dauer hängt an der Dateigröße und liegt bei wenigen Sekunden je 100 MB; so lange ist der Dienst nicht erreichbar.
- **Unlesbare Bilder:** Ein einzelnes defektes Bild hält den Umzug nicht auf. Der Rundgang lädt ohne dieses Bild, die Protokollzeile `unreadable_field` nennt Rundgang, Stand, Standort oder Geschoss und Feld. Der Inhalt steht weiter in der Kopie, sie also erst löschen, wenn keine solche Zeile offen ist. Das Panorama muss neu hochgeladen werden, vorher lässt sich der Rundgang nicht veröffentlichen.
- **Offene Editor-Fenster:** vor dem Update speichern und nach dem Update neu laden. Ein altes Fenster überträgt weiter den ganzen Entwurf mit Bildern, scheitert ab 8 MB an der neuen Grenze und bittet dann ums Neuladen. Was dort seit dem letzten Speichern geändert oder neu hochgeladen wurde, lag nie auf dem Server und ist danach weg.
- **Zurück zur alten Version:** Sie kann das neue Format nicht lesen. Dienst stoppen, `projects.vor-umzug-<kennung>.json` als `projects.json` zurücklegen und die alte Version starten. Änderungen und Anfragen seit dem Update fehlen dann.

### Bilder im Datenordner

Der Dienst löscht Bilddateien nicht von selbst. Ersetzte Panoramen bleiben liegen, weil „Rückgängig“, ein offenes Editor-Fenster oder der Papierkorb sie noch brauchen können. Beim Start meldet die Protokollzeile `images_unreferenced` Anzahl und Größe der Dateien ohne Verweis. Das ist kein Fehler. Die Warnung „verwiesene Bilddateien fehlen“ ist dagegen ernst zu nehmen: Dann ist `/data/images/` unvollständig, etwa nach einer teilweisen Wiederherstellung.

## Häufige Probleme

| Problem | Ursache | Lösung |
|---|---|---|
| 502 Bad Gateway | NPM nicht im Netzwerk `proxy` oder falscher Name | Schritt 2.1, Forward Hostname `rundgaenge` |
| Verwaltung von außen erreichbar | Zugriffsliste fehlt am Verwaltungs-Host | Schritt 6 |
| Anmeldung von außen erreichbar, Rest gesperrt | `location = /api/login` im Reiter *Advanced* hat eigene Regeln | Netze in `allow` an die Zugriffsliste anpassen (`deploy/npm-verwaltung.conf`) |
| Anmeldung springt zurück | Cookie wird nicht gespeichert (Aufruf über `http://` statt `https://` mit `TRUST_PROXY=1`) | Force SSL im NPM; Notzugang nur über `localhost` |
| „Fremder Ursprung nicht erlaubt“ beim Speichern | `ADMIN_ORIGIN` passt nicht zur Adresse im Browser | Wert in `deploy/.env` exakt wie in der Adresszeile (Schema, Name, ggf. Port) |
| „Sicherheitsprüfung fehlgeschlagen“ | Sitzung erneuert (z. B. zweite Anmeldung in anderem Tab) | Seite neu laden |
| Start bricht ab: „SECRET_KEY fehlt“ | `SECRET_KEY` nicht in `deploy/.env` | `openssl rand -base64 32` eintragen |
| Alle sind gesperrt | Viele Fehlversuche über dieselbe IP, `TRUST_PROXY` fehlt (dann zählt die IP des Proxys) | `TRUST_PROXY: "1"` (steht in `compose.proxy.yaml`), Dienst neu starten |
| Rundgang lässt sich nicht einbetten | Domain fehlt | Im Dialog „Teilen und exportieren“ unter „Erlaubte Einbettungs-Domains“ eintragen, gilt sofort. Oder in `EMBED_ORIGINS`, dann Dienst neu starten |
| Dienst startet nicht: „settings.json ist nicht lesbar“ | Datei beschädigt | Aus der Sicherung zurückspielen |
| Upload großer Panoramen oder KI-Zuordnung bricht ab | `client_max_body_size` zu klein | Verwaltungs-Host: 64m. Je Bild sind 24 MB erlaubt, ein KI-Lauf überträgt bis 48 MB, ein Speichern enthält keine Bilder mehr |
| Dienst startet nach dem Update nicht: „Datenstand nicht lesbar“ | Umzug gescheitert, meist voller Datenträger oder fehlende Schreibrechte auf `/data`, oder `projects.json` ist leer oder beschädigt | Grund aus der Meldung beheben, Dienst neu starten; `projects.json` ist unverändert. Eine leere Datei aus der Sicherung zurückspielen |
| Rundgang zeigt keine Bilder, öffentlich 404 auf `/bilder/…` | Rundgang zurückgenommen oder im Papierkorb, oder `/data/images/` fehlt | Veröffentlichung prüfen; Volume vollständig zurückspielen |
