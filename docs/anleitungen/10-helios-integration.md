---
titel: Einbindung in Helios
app-hilfe-id: helios-integration
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-12-01
---

# Einbindung in Helios

Wofür: Den Editor aus Helios heraus öffnen und Rundgänge Objekten zuordnen. Für Entwickler.

Grundlage ist `integration/HELIOS.md` im Repository.

## Aufruf

- Helios öffnet die Verwaltungsadresse mit `?objectId=…&unitId=…`.
- Läuft Helios auf demselben Docker-Host, intern über den Compose-Dienst `rundgang` (ein Port, 3010): `http://rundgang:3010/rundgang/…`, immer mit Präfix, statt über das Internet.
- Variante **ohne eigene Kopfzeile** nur für die Einbettung in einen Rahmen: `&embed=1`. Helios selbst öffnet den Editor im eigenen Fenster und setzt es nicht. Hilfe und KI-Einstellungen stehen dann neben den Reitern der Übersicht.
- Optionale Klartextnamen für Kopfzeile und Übersicht: `&unitName=EG%20links&objectName=Beispielstraße`. Ergebnis: „Helios · Einheit EG links · Beispielstraße“ in der Kopfzeile und „Vermarktung · Einheit EG links“ über dem Titel. Die Werte werden nur als Text angezeigt (gekürzt auf 80 Zeichen), nicht gespeichert und nicht geprüft – sie sind Beschriftung, keine Zugriffsgrenze.

Beispiel: `/?objectId=b-12&unitId=w-3&unitName=EG%20links&objectName=Beispielstra%C3%9Fe&embed=1`

## Neu gegenüber dem Ist-Stand

- Klartextnamen in der Kopfzeile („Helios · Einheit EG links · Beispielstraße“) kommen als zusätzliche Aufrufparameter `unitName`/`objectName` (siehe oben); eine Abfrage bei Helios ist nicht nötig.
- Die Verwaltung erlaubt Einbettung (`frame-ancestors`) nur von der Helios-Adresse (`HELIOS_ORIGIN`).
- Server-zu-Server-Aufrufe der API: `ALLOW_BASIC_AUTH=1` und HTTP-Basic (Benutzer `helios`) oder Sitzung über `POST /api/login` mit `X-CSRF-Token` – Einzelheiten in `integration/HELIOS.md`.
- Anmeldung: Ein Sitzungs-Cookie mit `SameSite=Strict` funktioniert im eingebetteten Rahmen nur, wenn Helios und Verwaltung zur selben Website gehören (Subdomains derselben Domain). Sonst Anmeldung über einen von Helios signierten Kurzzeit-Token vorsehen – vor der Umsetzung klären.

## Betrieb unter `/rundgang` (Basis-Pfad und Image)

Wofür: Den Dienst im Helios-Verbund unter derselben Adresse wie Helios betreiben, `<Helios-Adresse>/rundgang`. Für Entwickler und Betrieb.

- **`BASE_PATH=/rundgang`** setzen (leer lassen = Betrieb an der Wurzel wie bisher). Alle Adressen des Dienstes liegen dann unter dem Pfad: Editor `/rundgang/`, Anmeldung `/rundgang/login`, öffentlicher Viewer `/rundgang/r/<publicId>`, Prüfung `/rundgang/health`.
- Der **Proxy leitet den Pfad unverändert weiter**. Schneidet er `/rundgang` ab, findet der Dienst nichts (404).
- Helios und Rundgang teilen so den Ursprung: Die Anmeldung per Cookie funktioniert im eingebetteten Rahmen ohne Subdomains. Der Abschnitt zur Anmeldung weiter oben gilt damit nur noch für getrennte Adressen.
- **Image aus dem öffentlichen Repository:** `ghcr.io/<Besitzer>/theoria` mit den Tags `<x.y.z>`, `latest` (nur reine Versionen) und `main`. Es lässt sich ohne Anmeldung ziehen und braucht keine interne Adresse.
- **Image aus der Registry der Organisation:** `<Registry>/bamberger-it-services/theoria` mit Tag `develop-<sha12>` bzw. `develop` (Push auf `develop`), `main-<sha12>` bzw. `main` und `<version>` bzw. `latest` (Tag `v<version>`). `latest` gibt es nur für reine Versionstags `v<x.y.z>`. Für Installationen das feste Tag nehmen; es gehört zu genau einem Commit, wird bei einem erneuten Lauf aber neu gebaut und überschrieben.
- **Volume:** `/data` (Rundgänge, Bilder, Einstellungen). Mit in die Sicherung aufnehmen.
- **Umgebungsvariablen:** `BASE_PATH`, `SECRET_KEY`, `EDITOR_PASSWORD`, `TRUST_PROXY=1`, `TRUSTED_PROXIES`, `HELIOS_ORIGIN`, `ADMIN_ORIGIN`, `PUBLIC_ORIGIN`. Die Ursprünge ohne Pfad angeben, z. B. `https://helios.example`; den Pfad hängt der Dienst selbst an (Link, Einbettcode, QR-Code: `https://helios.example/rundgang/r/<publicId>`).
- **`TRUST_PROXY=1` nur mit HTTPS** am Proxy setzen: Das Sitzungs-Cookie ist dann `Secure`. Über reines HTTP verwirft der Browser es, die Anmeldung landet ohne Fehlermeldung wieder auf der Anmeldeseite.
- **`TRUSTED_PROXIES`** auf das Netz des Proxys setzen (z. B. das Docker-Netz `172.18.0.0/16`). Ohne Angabe vertraut der Dienst jedem `X-Forwarded-For`; jeder könnte sich damit eine andere Absender-IP geben, auch gegenüber der Anmeldesperre.
- **Aufruf aus Helios:** `/rundgang/?objectId=…&unitId=…` im eigenen Fenster, ohne `&embed=1`. Alle Pfade dieser Anleitung liegen dann unter `/rundgang`.
- Gespeicherte Rundgänge sind unabhängig vom Pfad: Ein Wechsel von der Wurzel auf `/rundgang` (oder zurück) braucht keine Umstellung der Daten. Bereits verschickte Links `/r/<publicId>` ändern sich dabei, Einbettungen und Links müssen angepasst werden.

## Umzug auf Theoria (einmalig)

Seit Version 0.4.0 heißt das Image `theoria` statt `rundgang`. Wer Theoria in Helios neu installiert, nimmt seine Daten so mit. **Updates danach sind ganz normal: Das Datenvolume bleibt, nichts muss kopiert werden.**

1. **`SECRET_KEY` und `EDITOR_PASSWORD` notieren** (aus der bisherigen Konfiguration in Helios, in den Passwortmanager). Die neue Installation braucht dieselben Werte, sonst sind gespeicherte KI-Schlüssel und Zugangsdaten nicht mehr lesbar.
2. Namen des Containers suchen (`docker ps`) und das Volume ermitteln, das unter `/data` liegt:

   ```bash
   docker inspect NAME-DES-CONTAINERS --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}'
   ```

3. Container stoppen und die Daten in eine Datei sichern:

   ```bash
   docker stop NAME-DES-CONTAINERS
   docker run --rm -v NAME-DES-VOLUMES:/data:ro -v "$PWD":/backup alpine tar czf /backup/theoria-daten.tgz -C /data .
   ```

4. In Helios die bisherige Installation entfernen. **Das alte Volume nicht löschen**, solange nicht alles geprüft ist. Dann mit dem Image `theoria` und den notierten Werten neu installieren.
5. Den neuen Container stoppen, sein Volume wie in Schritt 2 ermitteln und die Sicherung einspielen. Ist es dasselbe Volume wie vorher, entfällt dieser Schritt.

   ```bash
   docker stop NAME-DES-NEUEN-CONTAINERS
   docker run --rm -v NAME-DES-NEUEN-VOLUMES:/data -v "$PWD":/backup alpine sh -c 'tar xzf /backup/theoria-daten.tgz -C /data && chown -R 1000:1000 /data'
   docker start NAME-DES-NEUEN-CONTAINERS
   ```

6. Anmelden und prüfen, dass deine Rundgänge da sind. Die Datei `theoria-daten.tgz` enthält deine Daten: sicher aufbewahren oder löschen.

Einzelheiten und die Eintragungen für Helios stehen in `integration/HELIOS.md`.
