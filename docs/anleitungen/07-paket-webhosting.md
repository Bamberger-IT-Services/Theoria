---
titel: Exportpaket bei einem Webhoster hochladen
app-hilfe-id: paket-webhosting
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Exportpaket bei einem Webhoster hochladen

Wofür: Den Rundgang auf einem gemieteten Webspace (z. B. IONOS, Strato, all-inkl.) ausliefern – ohne eigenen Server.

> **Noch keinen Webspace oder keine Zugangsdaten?** Dann beginnen Sie mit [Noch keinen Webserver?](12-webserver-von-null.md). Dort steht Schritt für Schritt, wie Sie Webspace mieten, die Zugangsdaten finden und die ersten Dateien übertragen.

## Das brauchen Sie

- SFTP- oder FTPS-Zugangsdaten aus dem Kundenmenü des Hosters: Servername, Port, Benutzername und Passwort
- Die Adresse, unter der Ihr Webspace im Browser erreichbar ist, mit aktivem HTTPS
- Ein FTP-Programm, z. B. FileZilla (kostenlos)

## Schritte

1. **„Statische Website (ZIP)“** herunterladen (Bild in der [nginx-Anleitung](06-paket-nginx.md)) und auf dem eigenen Rechner entpacken. Es entsteht der Ordner `eg-links-beispielstrasse`.
2. In FileZilla mit den Zugangsdaten anmelden: oben **Server**, **Benutzername**, **Passwort** und **Port** eintragen, dann **„Verbinden“**. Bei SFTP den Servernamen mit `sftp://` beginnen, z. B. `sftp://ssh.ihr-anbieter.de`. Ist kein SFTP im Tarif, den Servernamen allein eintragen und bei der Rückfrage „FTP über explizites TLS“ wählen. Unverschlüsseltes FTP nicht verwenden. Die Frage nach einem unbekannten Fingerabdruck oder Zertifikat erscheint beim ersten Mal: Wenn Ihr Anbieter denselben Wert nennt, mit **OK** bestätigen.
3. **Server → Versteckte Dateien anzeigen** einschalten, damit `.htaccess` mit hochgeladen wird.
4. In FileZilla zeigt die linke Seite Ihren Rechner, die rechte den Webspace. Rechts in den Ordner wechseln, den der Anbieter ausliefert (oft `htdocs`, `public_html` oder `httpdocs`), mit Rechtsklick **„Verzeichnis erstellen“** den Ordner `rundgaenge` anlegen. Links in den entpackten Ordner wechseln und **alle Dateien darin** nach rechts in `rundgaenge` ziehen, z. B. nach `/htdocs/rundgaenge/`. Abwarten, bis alle Übertragungen unter „Erfolgreich“ stehen.
5. Aufrufen: `https://IHRE-DOMAIN.DE/rundgaenge/eg-links-beispielstrasse/`
6. Auf einer Seite einbinden, z. B. in WordPress mit **„Individuelles HTML“**:

   ```html
   <iframe src="/rundgaenge/eg-links-beispielstrasse/"
     style="width:100%;aspect-ratio:16/9;max-height:85vh;min-height:320px;border:0"
     allow="fullscreen" loading="lazy"></iframe>
   ```

Die `.htaccess` setzt Sicherheitsheader und erlaubt das Einbetten auf der eigenen Domain sowie auf den Domains, die beim Export unter **„Erlaubte Einbettungs-Domains“** standen. Fehlt sie auf dem Server, läuft der Rundgang trotzdem, nur ohne diesen Schutz.

## Häufige Probleme

| Problem | Lösung |
|---|---|
| Fehler 500 nach dem Hochladen | Der Hoster erlaubt einen Eintrag der `.htaccess` nicht, meist `Options`. Zeile `Options -Indexes` löschen |
| Rahmen bleibt leer | Domain fehlte beim Export in der Liste. Eintragen, neu exportieren, `.htaccess` ersetzen |
| Seite lädt, Bilder fehlen | Ordner unvollständig hochgeladen – erneut übertragen |
| Fehler 403 | Ordnerrechte auf 755, Dateien auf 644 |
