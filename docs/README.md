# Theoria · 3D-Rundgänge – Dokumentation

Anleitungen für Anwender und Administratoren. Diese Dateien sind die einzige Quelle: Die Anwendung zeigt sie in ihrer Hilfe an, Forgejo zeigt sie im Repository und im Wiki.

## Für Verwalter

- [Aufnahmen vorbereiten](anleitungen/01-aufnahmen.md) – Kameras, Anforderungen, Aufnahmepraxis
- [Den ersten Rundgang erstellen](anleitungen/02-erster-rundgang.md)
- [Standorte mit KI zuordnen](anleitungen/04-ki-zuordnung.md)
- [Noch keinen Webserver? So kommt dein Rundgang ins Internet](anleitungen/12-webserver-von-null.md)
- [Teilen und auf einer Website einbetten](anleitungen/05-teilen-einbetten.md)
- [Darstellung für Besucher wählen](anleitungen/11-darstellung.md)

## Für Webmaster

- [Exportpaket bei einem Webhoster hochladen](anleitungen/07-paket-webhosting.md)
- [Exportpaket auf einem eigenen nginx-Server einspielen](anleitungen/06-paket-nginx.md)

## Für Administratoren

- [Eigenständig installieren, mit Webserver](anleitungen/13-installation-eigenstaendig.md)
- [Betrieb hinter Nginx Proxy Manager](anleitungen/09-betrieb-proxy.md)
- [KI einrichten](anleitungen/03-ki-einrichten.md)
- [Webserver für den direkten Upload einrichten](anleitungen/08-ziel-sftp.md)

## Für Entwickler

- [Einbindung in Helios](anleitungen/10-helios-integration.md)
- Übergabe des Redesigns: [design/UEBERGABE.md](../design/UEBERGABE.md)

---

Pflege: Kopfdaten (`app-hilfe-id`, `gilt-ab-version`, `zuletzt-geprüft`) in jeder Datei aktuell halten. Eine neue Anleitung braucht zusätzlich einen Eintrag in `HELP_TOPICS` (`public/help-ui.js`), `npm test` prüft das. Rohes HTML im Markdown erscheint in der App als Text.

Bilder liegen in `bilder/`. `npm run docs:screens` erzeugt sie aus der echten Anwendung neu (Playwright, nicht im Image: `npm install --no-save playwright && npx playwright install chromium`). Bilder zu Funktionen, die das Skript noch nicht anklickt, bleiben unverändert und zeigen den Designprototyp.
