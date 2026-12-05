# Änderungen

## 0.5.0 (05.12.2026)

- **Anrede:** Oberfläche, Anleitungen und Installationsskript verwenden durchgehend „Sie“
- **Design:** Farben, Kopfzeile und Symbol nach dem Helios-Design; Abbildungen der Anleitungen neu erzeugt
- **Anfragen entfernt:** Die Anfrage-Funktion entfällt vollständig (Knopf und Formular für Besucher, auch in Paketen und als E-Mail-Link, Postfach, Schalter, Export-Auswahl). Gespeicherte Anfragen bleiben in `data/enquiries.json` liegen. Bereits ausgelieferte Pakete zeigen das alte Formular, bis sie neu exportiert oder hochgeladen werden; Absenden geht dort nicht mehr

## 0.4.3 (04.12.2026)

- **Image:** Das Label `org.opencontainers.image.version` enthält die Versionsnummer aus `package.json` statt `main-<sha12>`; der Commit steht in `org.opencontainers.image.revision`

## 0.4.2 (04.12.2026)

- **Teilen und exportieren:** Vor dem Veröffentlichen zeigen die Reiter jetzt ihre Inhalte als Vorschau; Link, Code, QR-Code, Paket und Upload sind bis dahin gesperrt
- **Doku-Bilder:** Die Kopfzeile zeigt Theoria
- **Anrede:** Die Texte im Teilen-Dialog und in den Veröffentlichungszielen verwenden „Sie“

## 0.4.1 (03.12.2026)

- **Versionen auf GitHub:** Der Export setzt je Version das Tag `v<x.y.z>`, GitHub baut dann die Images `<x.y.z>` und `latest`
- **Lizenz:** Betrieb als Dienstleistung für Dritte (Hosting, SaaS) ist nicht erlaubt; Rechteinhaberin ist bamberger/it

## 0.4.0 (03.12.2026)

- **Name:** Oberfläche, Anmeldeseite und Dokumentation heißen jetzt **Theoria** (vorher „Helios Rundgänge“)
- **Technische Namen:** Image `theoria` statt `rundgang`, Compose-Projekt und Datenvolume `theoria…`, Paketname `theoria`, Startdateien „Start/Stop Theoria.command“. **Einmalig nötig:** Daten ins neue Volume übernehmen (`deploy/daten-uebernehmen.sh`, Anleitungen 10 und 13). Die Helios-Bezüge (Objekt- und Einheit-ID, Kontextzeile, `BASE_PATH=/rundgang`) bleiben

## 0.3.1 (03.12.2026)

Korrektur: Der Export nach GitHub läuft jetzt an.

- **Export:** Der Workflow lief nie an, weil er das Runner-Label `docker` verlangte, das es hier nicht gibt; jetzt wie `image.yml`, und ohne `rsync`

## 0.3.0 (03.12.2026)

Öffentliches Repository Theoria: bereinigter Export, Image für Helios, Lizenz.

- **Lizenz:** `LICENSE`: Nutzung unverändert für jeden erlaubt, Änderungen, Forks, Weitergabe und Verkauf des Quelltexts nur mit Genehmigung; `package.json` verweist darauf
- **Öffentliches Repository:** Vorlage für einen GitHub-Workflow, der das Image nach `ghcr.io/<Besitzer>/theoria` baut (Tags `<x.y.z>`, `latest`, `main`), ohne Anmeldung ziehbar; interne Adressen und lokale Pfade in README und Doku durch Platzhalter ersetzt

## 0.2.0 (03.12.2026)

Veröffentlichen auf einem Webserver für Einsteiger, Betriebsart unter Helios, eigenständige Installation mit Webserver.

- **Teilen und exportieren:** „Link und Einbetten“ erklärt in einfacher Sprache, wofür Link, Einbettungscode und QR-Code gut sind, führt in vier Schritten durchs Einbetten und warnt, solange noch keine Website freigegeben ist; „Paket herunterladen“ erklärt, was ein Paket ist, und zeigt, wie das ZIP ins Internet kommt
- **Betriebsart:** `/api/distribution` meldet `operation` (`helios`, `webserver`, `standalone`). Unter Helios und mit mitinstalliertem Webserver sagt die Oberfläche, dass die Rundgänge schon ausgeliefert werden, und die Zielliste nennt die eingebaute Auslieferung entsprechend
- **Installationsprogramm:** `deploy/installieren.sh` fragt Webserver (Caddy mit automatischem HTTPS), Adressen und Zugang zur Verwaltung, legt `deploy/.env` und `deploy/Caddyfile` an und startet den Dienst; neu `deploy/compose.caddy.yaml` und die Anleitung „Eigenständig installieren, mit Webserver“
- **Webserver für Einsteiger:** neue Anleitung „Noch keinen Webserver?“ (Weg von null bis zum Link), Anleitungen zu Webhoster und SFTP konkreter, Teilen-Dialog mit Schritten und Link im leeren Zustand
- **Ziele:** Feldhinweise in einfacher Sprache, nach einem fehlgeschlagenen Verbindungstest erscheint ein Rat zur Ursache
- **Basis-Pfad:** `BASE_PATH` (z. B. `/rundgang`) für den Betrieb unter einer Helios-Adresse; ohne Angabe wie bisher
- **Image:** Forgejo-Workflow baut und veröffentlicht das Docker-Image (`develop`, `main`, Versionstags); Healthcheck beachtet `BASE_PATH`
- **Teilen unter Basis-Pfad:** öffentlicher Link, Einbettcode und QR-Code enthalten `BASE_PATH` (vorher fehlte `/rundgang`, der Link führte auf die Helios-Adresse)
- **Start:** `BASE_PATH` mit Abschnitten `.` oder `..` wird abgelehnt
- **Image:** `latest` nur bei reinen Versionstags `v<x.y.z>`; Bau holt das Basis-Image frisch (`--pull`)
- **Doku:** `TRUST_PROXY=1` nur mit HTTPS, `TRUSTED_PROXIES` empfohlen; Aufruf aus Helios im eigenen Fenster, Pfade unter `BASE_PATH`

## 0.1.0 (06.11.2026)

Erste Version nach der Design-Übergabe (Epic #2, Phasen 0–7).

- **Betrieb und Sicherheit:** zwei Ports für Rundgänge und Verwaltung, Anmeldung mit Sperre, CSRF- und Origin-Prüfung, strenge CSP, `SECRET_KEY`
- **Aussehen:** Layout und Abläufe nach dem Prototyp, Farben, Schrift und Logo von Bamberger IT Services
- **Übersicht:** Karten mit Stand, Papierkorb, Rückgängig
- **Editor:** Upload, Standorte, Hotspots, Info-Punkte, Grundriss, Speicherstatus, Entwurf und Veröffentlichung
- **Besucher:** neue Ansicht für Desktop und Smartphone, Darstellung wählbar
- **Räume:** Räume mit mehreren Ansichten, Grundriss-Kalibrierung, Sichtkegel
- **KI:** Zuordnung mit Prüfliste und Prüfmodus im Grundriss; Vorschläge werden nie automatisch übernommen
- **Teilen:** Link, QR-Code, Einbettung, Export als Paket, Upload per SFTP und FTPS
- **Hilfe:** Anleitungen im Editor, Anfragen im Postfach
- **Daten:** Bilder und Anfragen liegen in eigenen Dateien, `projects.json` enthält nur Verweise
