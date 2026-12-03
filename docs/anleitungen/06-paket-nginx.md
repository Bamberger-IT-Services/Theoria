---
titel: Exportpaket auf einem eigenen nginx-Server einspielen
app-hilfe-id: paket-nginx
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Exportpaket auf einem eigenen nginx-Server einspielen

> **Stand der Bilder:** Abbildungen aus dem Designprototyp, Beispielwerte erfunden.

Wofür: Den Rundgang unabhängig vom Dienst auf einem eigenen Webserver ausliefern.

## Das brauchst du

- SSH-Zugang zum Server mit sudo-Rechten
- nginx mit HTTPS für deine Domain

## Schritte

1. **„Teilen und exportieren“ → „Paket herunterladen“ → „Statische Website (ZIP)“** und herunterladen.

   ![Paket herunterladen](../bilder/screens/13-teilen-paket.jpg)

2. ZIP auf den Server kopieren und entpacken:

   ```sh
   scp rundgang-eg-links.zip benutzer@server:/tmp/
   ssh benutzer@server
   sudo mkdir -p /var/www/rundgaenge
   sudo unzip /tmp/rundgang-eg-links.zip -d /var/www/rundgaenge/
   ```

3. Im vorhandenen `server { … }`-Block der Website ergänzen:

   ```nginx
   location /rundgaenge/ {
       alias /var/www/rundgaenge/;
       index index.html;
   }
   location ~* ^/rundgaenge/.+\.(jpg|webp|png|js)$ {
       root /var/www;
       expires 30d;
   }
   ```

   nginx liest die mitgelieferte `.htaccess` nicht. Die `index.html` bringt die Content-Security-Policy selbst mit. Wer den Rundgang auf anderen Domains einbetten oder ihn davor schützen will, ergänzt im ersten `location`-Block die Zeile `Header set Content-Security-Policy` aus der `.htaccess` als `add_header Content-Security-Policy "…" always;`.

4. Prüfen und neu laden: `sudo nginx -t && sudo systemctl reload nginx`
5. Aufrufen: `https://IHRE-DOMAIN.DE/rundgaenge/eg-links-beispielstrasse/`

## Wichtig

- Eine Kopie lässt sich nicht zentral zurücknehmen und aktualisiert sich nicht. Bei Änderungen neu exportieren und ersetzen – oder [direkt hochladen lassen](08-ziel-sftp.md).
- Ein statischer Server speichert keine Anfragen. Das Anfrageformular sendet an den Dienst, öffnet eine E-Mail oder ist ausgeblendet (**„Anfrageformular im Export“**). War es im veröffentlichten Stand aus, fehlt es auch im Paket.
- **An diesen Dienst senden** braucht `PUBLIC_ORIGIN`, und die Domain der Website muss unter **„Erlaubte Einbettungs-Domains“** stehen. Sonst lehnt der Dienst die Anfrage ab.
- **E-Mail-Link** nennt die eingetragene Adresse im Paket. Sie ist damit öffentlich.
- Das Paket enthält nur den veröffentlichten Stand: keine Entwürfe, keine Anfragen, keine internen Kennungen, keine Zugangsdaten.
- **Einzelne HTML-Datei:** Alle Bilder stecken in der Datei, sie läuft per Doppelklick ohne Webserver. Ein Anfrageformular an den Dienst gibt es dort nicht, weil eine Datei auf der Festplatte keine Adresse hat. Die ZIP-Fassung läuft dagegen nur über einen Webserver.

## Häufige Probleme

| Problem | Lösung |
|---|---|
| Weiße Seite, Konsole meldet falschen MIME-Typ | nginx muss `.js` als JavaScript ausliefern, `mime.types` einbinden |
| Bilder fehlen | Aufruf ohne Schrägstrich am Ende, oder Ordner unvollständig kopiert |
