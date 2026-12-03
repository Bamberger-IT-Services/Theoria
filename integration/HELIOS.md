# Anschluss an Helios Vermarktung

Der Dienst ist ein ergänzender Rundgang-Editor nach Design v0.11.0. Die bestehende Helios-App besitzt derzeit noch keinen aktivierten Marketing-Modulvertrag. Dieses Zusatzmodul wird eigenständig fertiggestellt; die zentrale Einbindung folgt später. Es ist deshalb noch nicht in der zentralen Rechteprüfung registriert.

## Vorbereiteter Objektkontext

Alle Pfade gelten relativ zu `BASE_PATH`: Unter `/rundgang` heißt es also `/rundgang/?objectId=…`, `/rundgang/api/projects`, `/rundgang/r/:publicId` usw. (siehe „Betrieb unter `/rundgang`“).

- `/?objectId=<Gebäude-ID>&unitId=<Wohnungs-ID>` öffnet die Rundgänge zur Einheit. Neue Projekte übernehmen beide Kennungen.
- Optional: `&unitName=…&objectName=…` (Klartext für Kopfzeile und Übersicht, nur Anzeige) und `&embed=1` (ohne eigene Kopfzeile, nur für die Einbettung in einen Rahmen; Helios öffnet den Editor im eigenen Fenster und braucht es nicht).
- `/?project=<Projekt-ID>` öffnet einen konkreten Editor.
- `GET /api/projects?unitId=…&objectId=…` liefert gefilterte Projektkarten einschließlich Veröffentlichungsstatus und öffentlicher Kennung; zusätzlich (optional auswertbar) `publishedAt`, `draftChanged` (Entwurf weicht vom veröffentlichten Stand ab), `deletedAt`, `sceneCount`, `hasFloorplan`, `hasPreview`. Mit `trash=1` die Rundgänge im Papierkorb.
- `GET /api/projects/:id/preview` liefert das erste Panorama als Vorschaubild der Karte (404 ohne Bild).
- `POST /api/projects` nimmt `{objectId, unitId}` entgegen.
- `GET/PUT /api/projects/:id` liest/speichert den Entwurf. Bildfelder sind Verweise wie `/bilder/<sha256>.jpg`; eingebettete `data:`-Bilder werden beim Speichern weiter angenommen und zu Verweisen, die Anfrage ist aber auf 8 MB begrenzt.
- `POST /api/projects/:id/images` lädt ein Bild hoch (JPEG, PNG oder WebP als Rohdaten, `Content-Type` passend zum Inhalt, höchstens 24 MB) und liefert `{ image }`.
- `GET /bilder/<name>` liefert ein Bild: ohne Anmeldung nur aus veröffentlichten Ständen, sonst nach Anmeldung.
- `POST /api/projects/:id/publish` veröffentlicht einen getrennten Stand.
- `POST /api/projects/:id/unpublish` nimmt die Freigabe zurück.
- `/r/:publicId` ist der öffentliche Viewer ohne Editor-Anmeldung.

Die Filter sind eine Zuordnung und **keine Berechtigungsgrenze**. Vor einer Anbindung mehrerer Helios-Accounts sind serverseitig geprüfte Account-Zuordnung und Rechte erforderlich. Interne Kennungen sind im veröffentlichten Datensatz nicht enthalten.

## Bestehender Helios-Anschlusspunkt

`apps/web/app/dashboard/immobilien/wohnungen/[id]/vermieten/page.tsx` enthält die Vermarktung und derzeit einen Platzhalter für den Rundgang. Dort werden bereits der Immobilienkontext und die Zugriffsrechte der Einheit geprüft. Nach Aktivierung des Marketing-Features kann dort der Rundgang-Einstieg mit Gebäude-/Wohnungs-ID platziert werden. Eine reine Übergabe von IDs über die URL darf diese Prüfung nicht ersetzen.

Modul- und Feature-Kennungen müssen aus der Management Console kommen; dieser Dienst veröffentlicht kein konkurrierendes Modulmanifest. Für die echte Einbindung bleiben die Übernahme der Helios-Sitzung, Account-Trennung, serverseitige Modulfreigabe und Navigationstests offen.

## Anmeldung für die Anbindung (ab Phase 0)

Die Verwaltung (API und Editor) verlangt eine Anmeldung; HTTP-Basic im Browser gibt es nicht mehr.

- **Eingebetteter Editor (Browser):** Anmeldeseite `/login`, danach Sitzungs-Cookie (`HttpOnly`, `SameSite=Strict`, 8 h). Unter `<Helios-Adresse>/rundgang` (gleicher Ursprung, siehe unten) funktioniert das auch eingebettet. Nur bei getrennten Adressen gilt: Im iframe klappt es nur, wenn Helios und die Verwaltung Subdomains derselben Domain sind. Die Verwaltung erlaubt Einbettung nur von `HELIOS_ORIGIN`.
- **Server-zu-Server (Helios-Backend → API):** entweder `ALLOW_BASIC_AUTH=1` setzen und `Authorization: Basic` mit Benutzer `helios` und `EDITOR_PASSWORD` senden, oder `POST /api/login` mit `{"password": …}`, dann Cookie und `X-CSRF-Token` (aus der Antwort oder `GET /api/session`) bei jeder schreibenden Anfrage mitsenden. Ein gesendeter `Origin`-Header muss `ADMIN_ORIGIN` entsprechen.
- Fehlversuche zählen in beiden Fällen zur Sperre (5 je IP, 15 Minuten).
- Spätere echte Helios-Anmeldung (signierter Kurzzeit-Token statt gemeinsamem Passwort) bleibt offen.

## Betrieb unter `/rundgang` (Basis-Pfad und Image)

Helios betreibt den Dienst unter `<Helios-Adresse>/rundgang` (Entscheidung 16.11.2026, Helios-Issue #952). Helios und Rundgang haben dann denselben Ursprung: Das Sitzungs-Cookie (`SameSite=Strict`) und der Rahmen (`frame-ancestors`) funktionieren ohne Subdomains.

**`BASE_PATH`** (Standard leer = Wurzel wie bisher; Beispiel `/rundgang`, ohne Schrägstrich am Ende):

- Alle Routen liegen unter dem Pfad: `/rundgang/` (Editor), `/rundgang/login`, `/rundgang/api/…`, `/rundgang/bilder/…`, `/rundgang/r/<publicId>` (öffentlicher Viewer), `/rundgang/health`. Anfragen außerhalb des Pfads, auch `/health`, beantwortet der Dienst mit 404; `/rundgang` ohne Schrägstrich leitet auf `/rundgang/` um.
- **Der Proxy leitet den Pfad unverändert weiter** (nichts abschneiden): `/rundgang/…` von Helios geht als `/rundgang/…` an den Dienst (Port 3010, ein Port für alles).
- Seiten, Skripte und CSS erhalten den Präfix beim Ausliefern; die Skripte lesen ihn aus `<meta name="base-path">`. Weiterleitungen (`/login`, `/`) und das Sitzungs-Cookie (`Path=/rundgang`; hinter Proxy `__Secure-helios_session` statt `__Host-…`) tragen ihn ebenfalls.
- Gespeicherte Daten bleiben pfadneutral: In `projects.json` und im veröffentlichten Stand stehen weiter `/bilder/<sha256>.jpg`. Der Dienst setzt den Präfix beim Antworten davor und entfernt ihn beim Lesen von Anfragen. Die API liefert und erwartet Bildverweise daher **mit** Präfix (`/rundgang/bilder/…`); bestehende Projekte laufen ohne Migration weiter.
- `POST /api/projects/:id/publish` liefert `url` mit Präfix (`/rundgang/r/<publicId>`). `PUBLIC_ORIGIN` bleibt ein Ursprung ohne Pfad; der Dienst hängt `BASE_PATH` selbst an (`publicBase` in `GET /api/distribution`, daraus Link, Einbettcode und QR-Code, sowie das Export-Anfrageformular).
- Aufruf aus Helios: `/rundgang/?objectId=…&unitId=…` im eigenen Fenster (ohne `&embed=1`; das bleibt der Einbettung in einen Rahmen vorbehalten).

**Image** (öffentlich: `ghcr.io/<Besitzer>/theoria`, Tags `<x.y.z>`, `latest`, `main`; oder Registry der Organisation): `<Registry>/bamberger-it-services/rundgang`

| Tag | Quelle |
|---|---|
| `develop-<sha12>`, `develop` | Push auf `develop` |
| `main-<sha12>`, `main` | Push auf `main` |
| `<version>`, `latest` | Tag `v<x.y.z>` (z. B. `v1.2.3` → `1.2.3`) |
| `<version>` | anderes Tag `v…` (z. B. `v1.3.0-rc1`), ohne `latest` |

Das feste Tag (`…-<sha12>`, `<version>`) gehört zu genau einem Commit; die Registry schützt es aber nicht: Ein erneuter Lauf desselben Workflows baut es neu und überschreibt es (gleicher Quellstand, frische Basis-Images). Das bewegliche Tag (`develop`, `main`, `latest`) folgt erst nach erfolgreichem Upload des festen. Installationen sollten das feste Tag verwenden.

**Was Helios eintragen muss** (Compose-Dienst `rundgang`):

- `image: <Registry>/bamberger-it-services/rundgang:<tag>`; ohne HTTPS muss der Docker-Daemon die Registry als `insecure-registries` kennen.
- Volume: `/data` (Projekte, Bilder, KI-Konfiguration, Einstellungen) als benanntes Volume oder Ordner, Sicherung nicht vergessen. Der Dienst läuft als Benutzer `node` (UID 1000) und schreibt nur nach `/data`.
- Umgebungsvariablen: `BASE_PATH=/rundgang`, `SECRET_KEY` (Pflicht, erzeugen mit `openssl rand -base64 32`, getrennt sichern), `EDITOR_PASSWORD` (Pflicht, mindestens 16 Zeichen), `TRUST_PROXY=1` (nur hinter einem Proxy mit HTTPS: Das Sitzungs-Cookie ist dann `Secure`, über HTTP verwirft es der Browser und die Anmeldung kehrt stumm zur Anmeldeseite zurück), dazu `TRUSTED_PROXIES=<Netz des Proxys>` (z. B. das Docker-Netz `172.18.0.0/16`; ohne Angabe vertraut der Dienst jedem `X-Forwarded-For` und damit jeder angegebenen Absender-IP, auch für die Anmeldesperre), `HELIOS_ORIGIN=<Helios-Ursprung>`, `ADMIN_ORIGIN=<Helios-Ursprung>`, `PUBLIC_ORIGIN=<Helios-Ursprung>` – jeweils nur Ursprung ohne Pfad, z. B. `https://helios.example`. `PORT` bleibt 3010; ohne `ADMIN_PORT` bedient ein Port Besucher und Verwaltung.
- Healthcheck steckt im Image (`${BASE_PATH}/health`); kein Port nach außen veröffentlichen, nur im Docker-Netz erreichbar machen.
- Server-zu-Server aus Helios: `http://rundgang:3010/rundgang/api/…` (mit Präfix).
