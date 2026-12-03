# Theoria · 3D-Rundgänge

Eigenständiger Docker-Dienst als Ergänzung der Vermarktung, angelehnt an den Helios-Designentwurf v0.11.0. Die zentrale Einbindung in Helios-App und Management Console erfolgt später. Dieses Paket ist das separat betreibbare Zusatzmodul.

## Auf diesem Mac starten

Doppelklick auf **Start Theoria.command** baut und startet die lokale Docker-Vorschau und öffnet den Browser. **Stop Theoria.command** stoppt nur den Dienst; gespeicherte Rundgänge bleiben erhalten. Docker/Colima muss vorher laufen.

## Bedienung

Editor auf http://localhost:3500 öffnen. Die lokale Vorschau (Startdatei) läuft ohne Anmeldung. Im normalen Docker-Betrieb erscheint zuerst die Anmeldeseite: dort nur das Passwort eingeben (`EDITOR_PASSWORD`, steht ausschließlich in der `.env`). „Abmelden“ steht oben rechts; die Sitzung endet spätestens nach 8 Stunden.

Die Übersicht zeigt die Rundgänge als Karten mit Stand (Entwurf, Veröffentlicht, Entwurf geändert) und im Reiter **Papierkorb** die gelöschten. Löschen fragt nach; die Meldung unten bietet kurz „Rückgängig“. Hell/Dunkel folgt der Systemeinstellung. Aus Helios: `?objectId=…&unitId=…`, optional `unitName`/`objectName` als Klartext für die Kopfzeile und `embed=1` ohne eigene Kopfzeile (siehe `integration/HELIOS.md`).

Rundgang anlegen und die equirektangularen Panoramen auf die Upload-Fläche ziehen; jedes Bild wird ein Standort, abgelehnte Dateien stehen mit Grund in der Liste. Mit der Werkzeugleiste im Panorama („Übergang setzen“, „Info-Punkt“, „Als Startblick“) verbinden und ausrichten, im Inspektor rechts bearbeiten. Optional einen Grundriss hochladen und die Position der Standorte anklicken.

Änderungen werden automatisch auf dem Server gespeichert; der Kopf zeigt den Stand, bei einem Fehler erscheint eine Leiste mit „Jetzt erneut versuchen“. „Veröffentlichen“ erzeugt nach Rückfrage einen getrennten öffentlichen Stand mit dauerhaftem Link. Änderungen am Entwurf werden erst nach erneutem Veröffentlichen öffentlich; der Kopf nennt sie. „Veröffentlichung zurücknehmen“ im Menü „…“ sperrt den Link wieder.

## Betrieb

`docker compose up -d --build` startet den Dienst (ein Port, 127.0.0.1:3500). `docker compose stop` stoppt ihn. Im lokalen Startbetrieb werden Projekte, Bilder und KI-Konfiguration direkt aus dem Workspace-Unterordner `data/` eingebunden. Diesen Ordner regelmäßig sichern. Der allgemeine Serverbetrieb ohne Workspace-Override kann weiterhin ein benanntes Docker-Volume verwenden.

**Produktion im Internet:** `deploy/compose.proxy.yaml` hinter dem Nginx Proxy Manager, Anleitung `docs/anleitungen/09-betrieb-proxy.md`. Dann laufen zwei Listener aus derselben Anwendung:

| Port | Variable | Beantwortet |
|---|---|---|
| 3010 | `PUBLIC_PORT` | nur `/r/…`, `/api/public/…`, Viewer-Dateien (`viewer.js`, `pano.js`, Three.js, `style.css`, später `fonts/`, `brand/`) und `/health` – alles andere 404 |
| 3011 | `ADMIN_PORT` | Anmeldung, Editor, API und zur Vorschau auch `/r/…` |

Ohne `ADMIN_PORT` bleibt es bei einem Port (`PORT`) für alles – für lokale Entwicklung und Vorschau.

**Umgebungsvariablen**

| Variable | Bedeutung |
|---|---|
| `EDITOR_PASSWORD` | Passwort der Verwaltung. In Produktion Pflicht (mind. 16 Zeichen). Leer + `NODE_ENV=development` = ohne Anmeldung (nur lokale Vorschau). |
| `SECRET_KEY` | 32 Byte, base64 (`openssl rand -base64 32`). Verschlüsselt KI-Schlüssel und Zugangsdaten der Veröffentlichungsziele mit AES-256-GCM. In Produktion Pflicht – ohne ihn bricht der Start mit Meldung ab. Getrennt von der Datensicherung aufbewahren. |
| `TRUST_PROXY` | `1` hinter dem Proxy: `X-Forwarded-For` (letzter Eintrag) für die Fehlversuch-Sperre, Cookie mit `Secure` und `__Host-`-Präfix. |
| `PUBLIC_ORIGIN`, `ADMIN_ORIGIN` | Erlaubte Ursprünge für schreibende Anfragen (Origin-Prüfung). Ohne Angabe: Abgleich mit dem Host. Der erste Wert von `PUBLIC_ORIGIN` ist die öffentliche Adresse für Link, Einbettungscode, QR-Code und das Anfrageformular im Export. Bei getrennten Hosts also setzen. |
| `EMBED_ORIGINS` | Websites, die Rundgänge per iframe einbetten dürfen (`frame-ancestors`). Dazu kommen die Domains aus den Einstellungen (`DATA_DIR/settings.json`, im Dialog „Teilen und exportieren“). |
| `HELIOS_ORIGIN` | Einzige Adresse, die die Verwaltung einbetten darf (sonst nur die Verwaltung selbst). |
| `DOCS_URL` | Optional: Adresse von `docs/` auf Forgejo, nur http(s). Die Hilfe zeigt dann „Auf Forgejo öffnen“. |
| `ALLOW_BASIC_AUTH` | `1` = API-Clients (z. B. ein Helios-Server) dürfen sich per HTTP-Basic (Benutzer `helios`, Passwort `EDITOR_PASSWORD`) anmelden. Der Browser bekommt nie einen Basic-Dialog. |

**Anmeldung und Schutz:** Anmeldeseite `/login`, `POST /api/login` (`{"password": …}`), `POST /api/logout`, `GET /api/session` (liefert den CSRF-Token). Sitzung im Speicher (nach Neustart neu anmelden), Cookie `HttpOnly`, `SameSite=Strict`, 8 Stunden. Nach 5 Fehlversuchen je IP 15 Minuten Sperre mit Wartezeit in der Meldung. Schreibende Anfragen brauchen den Header `X-CSRF-Token` der Sitzung und einen erlaubten `Origin`. Die frühere HTTP-Basic-Anmeldung im Browser entfällt; API-Clients nutzen `ALLOW_BASIC_AUTH=1` oder die Sitzung (Login, Cookie und `X-CSRF-Token` mitsenden).

**Sicherheitsheader:** öffentlich `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'self' <EMBED_ORIGINS>`, Verwaltung zusätzlich `X-Robots-Tag: noindex`, `frame-ancestors` nur `HELIOS_ORIGIN`; beide `nosniff`, `Referrer-Policy`, `Permissions-Policy`. Kein `unsafe-inline`: Positionen werden per CSSOM (`element.style.left`) gesetzt, das die CSP nicht betrifft.

**Protokoll:** JSON-Zeilen auf der Konsole (`docker compose logs`): Start, Anmeldung, Fehlversuch, Sperre, Abmelden, abgelehnte CSRF-/Origin-Prüfung, Veröffentlichen, Zurücknehmen, Löschen, Wiederherstellen – ohne Passwörter, Schlüssel, Sitzungskennungen oder Bildinhalte. `/health` liefert nur `{"status":"ok"}`.

**Umstellung auf SECRET_KEY:** Beim ersten Start mit `SECRET_KEY` werden KI-Einstellungen, die mit der alten Masterdatei `data/ai-master.key` verschlüsselt sind, umgeschlüsselt; die Masterdatei heißt danach `ai-master.key.migriert` und wird nicht mehr verwendet (nach erfolgreicher Prüfung löschen). Die Startdatei legt `SECRET_KEY` bei Bedarf zusätzlich in der Workspace-`.env` an.

Für einen vorhandenen nginx-Webserver liegt unter `deploy/nginx-location.conf.example` eine Vorlage für eine eigene HTTPS-Subdomain (ein Port). Der Dienst erwartet Betrieb an der Wurzel einer Subdomain; ein URL-Unterpfad wird nicht unterstützt. Für externen Betrieb niemals die lokale Vorschaukonfiguration verwenden.

Je Bild sind bis zu 24 MB möglich. Bilder werden einzeln hochgeladen und unter `data/images/` abgelegt, Anfragen in `data/enquiries.json`; `data/projects.json` enthält nur Verweise. Ein Speichervorgang überträgt keine Bilder und ist auf 8 MB begrenzt, ein KI-Lauf auf 48 MB. Ältere Datenordner werden beim ersten Start umgezogen, siehe Anleitung 09.

## Basis-Pfad und Docker-Image (Betrieb in Helios)

Mit `BASE_PATH=/rundgang` läuft der Dienst unter `<Adresse>/rundgang` (Standard: leer, Betrieb an der Wurzel). Der Proxy muss den Pfad unverändert weiterreichen. Gespeicherte Daten bleiben pfadneutral, bestehende Projekte laufen weiter.

Ein Workflow baut bei Push auf `develop` und `main` sowie bei Tags `v*` (nicht bei Pull-Requests) das Image und lädt es in die Registry der Organisation hoch (`<Registry>/bamberger-it-services/theoria`). Im öffentlichen Repository gibt es dafür `.github/workflows/image.yml`: Es baut bei Tags `v*` und Push auf `main` das Image nach `ghcr.io/<Besitzer>/theoria` (Tags `<x.y.z>`, `latest`, `main`), ohne Anmeldung ziehbar, sobald das Paket auf „öffentlich“ steht. Tags: `develop-<sha12>` und `develop`, `main-<sha12>` und `main`, bei `v1.2.3` die Tags `1.2.3` und `latest`. Das Image läuft als Benutzer `node`, speichert nach `/data` (Volume) und prüft `${BASE_PATH}/health`.

Helios zieht das Image mit festem Tag und setzt `BASE_PATH=/rundgang`, `SECRET_KEY`, `EDITOR_PASSWORD`, `TRUST_PROXY=1`, `HELIOS_ORIGIN`, `ADMIN_ORIGIN`, `PUBLIC_ORIGIN` und das Volume `/data`. Einzelheiten: `integration/HELIOS.md`, `docs/anleitungen/10-helios-integration.md`. Für den Workflow nötig: Repository-Variable `REGISTRY_BENUTZER`, Repository-Secret `REGISTRY_TOKEN` (Recht `write:package`), optional `REGISTRY` und `REGISTRY_HTTP=true`.

## Lizenz

Theoria darf jeder kostenlos und unverändert nutzen, privat und geschäftlich. Änderungen, Forks, Weitergabe und Verkauf des Quelltexts sowie der Betrieb als Dienstleistung für Dritte sind nicht erlaubt, siehe `LICENSE`. Fremdkomponenten haben ihre eigenen Lizenzen.

## Aktuelle Grenzen

Noch keine Übernahme der Helios-Benutzerrechte oder Lizenzprüfung. Keine automatische Unkenntlichmachung von Personen und Hausnummern. Panoramen vor Freigabe selbst prüfen. Das freigegebene Anfrageformular speichert Anfragen im Editor. E-Mail-Benachrichtigungen, Logo/Themes und Helios-Konsole sind noch nicht angebunden. Hotspots werden im Inspektor des Editors bearbeitet: Ziel, Rückweg als Schalter, Position per Ziehen im Panorama oder über Felder.

## Entwicklung

Node.js ab 24, keine Paketinstallation nötig. `npm start` startet lokal. `npm test` prüft Zugriffsschutz, Anmeldung/Sperre/CSRF, Routentrennung der zwei Ports, Sicherheitsheader, Verschlüsselung und den Veröffentlichungsablauf. Three.js ist lokal beigelegt; Lizenz siehe THREE-LICENSE.txt.

## Lokale Prüfung auf diesem Mac

Die Vorschau läuft auf http://localhost:3500 ohne Anmeldung und ist nur über 127.0.0.1 erreichbar. Start per Doppelklick auf die Startdatei im Workspace; sie übergibt auch die separate Datenkonfiguration. Diese Vorschaukonfiguration ausschließlich lokal verwenden; der normale Docker-Start nutzt weiterhin den passwortgeschützten Editor.


## Grundriss und KI-Zuordnung

Links ein Panorama auswählen und im Grundriss auf seinen Aufnahmeort klicken. Nummerierte Punkte können direkt gezogen oder nach Tastaturfokus mit den Pfeiltasten verschoben werden. Die ausgewählte Aufnahme wird im Grundrissbereich genannt; Änderungen werden automatisch gespeichert.

Unter **KI-Einstellungen** in drei Schritten einrichten: Anbieter (OpenAI, Anthropic, Google Gemini oder ein lokaler Server mit OpenAI-kompatibler Schnittstelle), Schlüssel bzw. Server-Adresse prüfen (`POST /api/ai/check`), Modell aus der Kontoliste oder „Andere Modellkennung“. Der Schlüssel wird serverseitig mit `SECRET_KEY` (AES-256-GCM) verschlüsselt gespeichert und nicht wieder an den Browser ausgegeben. `SECRET_KEY` liegt nicht im Volume; eine Datensicherung allein reicht daher nicht, um die Schlüssel zu lesen. Ohne `SECRET_KEY` (nur Entwicklung) dient wie früher eine Masterdatei im Datenordner. Die spätere Übernahme in Ray bleibt vorbereitetes Folgevorhaben.

**Mit KI zuordnen** zeigt die Aufgabenbeschreibung und eine ausdrückliche Bestätigung der Übertragung. Gesendet werden der verkleinerte Grundriss, die verkleinerten Panoramen, ihre internen Zuordnungskennungen und Raumnamen sowie optionale Hinweise; keine Anfragen, Adresse oder sonstige Projektfelder. Erst nach Bestätigung startet die Anfrage, sie lässt sich abbrechen. Die Ergebnisse erscheinen zur Prüfung mit Begründung und KI-Selbsteinschätzung. Das ist keine kalibrierte Genauigkeitsmessung. Je Vorschlag entscheidet ein Mensch: Übernehmen, Nur Name und Raum oder Ablehnen, in der Liste oder im Grundriss-Prüfmodus. Ein Lauf kennt alle Grundrisse und Räume; ein Geschosswechsel geschieht nur durch Übernehmen. Keine automatische Veröffentlichung oder Änderung von Hotspots.

Die Aufgabenbeschreibung liegt nachvollziehbar in `ai.mjs` und kann vor jedem Lauf im Dialog gelesen werden. Koordinaten beziehen sich auf das gesamte Grundrissbild. Unklare Positionen soll das Modell offen lassen. Bis zu 30 Panoramen pro KI-Lauf, Laufzeitlimit drei Minuten (lokaler Server 280 Sekunden). Tests verwenden ausschließlich simulierte Anbieterantworten; ein echter Qualitätstest benötigt einen gültigen Schlüssel und eine bestätigte Bildübertragung.

API-Referenzen: https://developers.openai.com/api/docs/guides/images-vision und https://developers.openai.com/api/docs/guides/structured-outputs.


## Verzeichnisstruktur nach dem Umzug

Service-Code: der geklonte Ordner dieses Repositories.

Lokale Daten und Startdateien: Standard `~/_Workspace/3D Rundgang und Webserver mit KI erstellen und verteilen`, abweichend über `RUNDGANG_WORKSPACE`.

- `data/`: aktive Projekte, Bilder und verschlüsselte KI-Einstellungen (nach der Umstellung auf `SECRET_KEY` liegt die alte Masterdatei als `ai-master.key.migriert` daneben).
- `local-assets/`: vorbereitete Testbilder; Originale liegen unverändert an ihrem ursprünglichen Ort.
- `.env` und `.local-docker/`: lokale Konfiguration (Passwort, `SECRET_KEY`), außerhalb des Codeordners.

Die Start-/Stop-Dateien im Workspace rufen die Dateien im Service-Code auf. `compose.workspace.yaml` bindet die Daten mit den Rechten des lokalen Benutzers ein. `RUNDGANG_WORKSPACE` kann einen abweichenden Datenordner vorgeben. Die Vorschau bleibt auf http://localhost:3500/ erreichbar. Für direkte Node-Entwicklung `DATA_DIR` explizit auf den Workspace-Unterordner `data` setzen.

Der frühere Datenträger `heliosrundgaenge_rundgaenge` ist als Rückfallkopie erhalten und wird im lokalen Workspace-Betrieb nicht mehr beschrieben. Entfernen erst nach gesonderter Freigabe.

Die Modellauswahl der KI-Einstellungen kommt aus der Liste des Kontos bzw. des lokalen Servers, dazu eine eigene Modellkennung. Die Auswahl wird erst beim Speichern übernommen; sie löst keine KI-Auswertung aus.

### Öffentliche Panoramaansicht

Vorschau und öffentliche Rundgänge verwenden eine bildschirmfüllende Panoramaansicht.
Mehrere Geschosse erscheinen als Umschalter am Grundriss, kalibrierte Standorte zeigen dort die Blickrichtung. Der Grundriss liegt einklappbar im Bild; die Raumauswahl zeigt Vorschaubilder und
markiert den aktuellen Standort. Auf schmalen Bildschirmen ist der Grundriss
zunächst eingeklappt. Zoom, Vollbild (bei Browser-Unterstützung) und Objektinformationen
sind direkt erreichbar. Anfragen bleiben im Objektinfo-Dialog verfügbar.
Mehrere Aufnahmestandorte behalten ihre individuellen Namen; sie werden nicht
aufgrund unsicherer Namensähnlichkeiten zusammengefasst.
