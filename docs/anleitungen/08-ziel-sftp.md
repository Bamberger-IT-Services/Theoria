---
titel: Webserver für den direkten Upload einrichten
app-hilfe-id: ziel-sftp
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Webserver für den direkten Upload einrichten

> **Stand der Bilder:** Abbildungen aus dem Designprototyp, Beispielwerte (Hosts, Schlüssel, Fingerabdrücke) erfunden.

Wofür: Die Anwendung lädt den Rundgang beim Veröffentlichen selbst auf Ihren Webserver und entfernt ihn beim Zurücknehmen wieder.

## Das brauchen Sie

- Administratorrechte in der Anwendung
- `SECRET_KEY` in der Konfiguration: Ohne ihn lassen sich keine Zugangsdaten speichern
- SSH-Zugang zum Webserver (eigener Server) oder SFTP-Zugang beim Hoster

## A · Eigener Linux-Server

1. Eigenen Benutzer nur für die Rundgänge anlegen:

   ```sh
   sudo adduser --disabled-password --gecos "" rundgang
   sudo mkdir -p /var/www/rundgaenge
   sudo chown rundgang:www-data /var/www/rundgaenge
   sudo chmod 2775 /var/www/rundgaenge
   ```

2. In der Anwendung **„Veröffentlichungsziele“ → „Ziel hinzufügen“ → SFTP → Anmeldung „SSH-Schlüssel“** und **„Öffentlichen Schlüssel kopieren“**. Auf dem Server eintragen:

   ```sh
   sudo -u rundgang mkdir -p ~rundgang/.ssh
   echo "ssh-ed25519 AAAA… rundgaenge@helios" | sudo -u rundgang tee -a ~rundgang/.ssh/authorized_keys
   sudo chmod 600 ~rundgang/.ssh/authorized_keys
   ```

3. Empfohlen: Benutzer auf SFTP und diesen Ordner beschränken (`/etc/ssh/sshd_config`):

   ```
   Match User rundgang
       ChrootDirectory /var/www
       ForceCommand internal-sftp
       AllowTcpForwarding no
       X11Forwarding no
   ```

   `/var/www` muss dafür `root` gehören und darf für andere nicht beschreibbar sein. Der Zielordner in der Anwendung ist dann `/rundgaenge`. Danach `sudo sshd -t && sudo systemctl reload ssh`.

4. Ordner im Webserver ausliefern, z. B. nginx: `location /rundgaenge/ { alias /var/www/rundgaenge/; }`
5. Fingerabdruck für die Bestätigung ermitteln: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`

## B · Webhoster

Wer noch keinen Webspace hat: Die Schritte vom Mieten bis zu den Zugangsdaten stehen in [Noch keinen Webserver?](12-webserver-von-null.md), samt Zuordnung, welche Angabe in welches Feld gehört.

Kurz: Im Kundenmenü einen SFTP-Zugang anlegen (zu finden unter „FTP“, „SFTP“, „SSH“ oder „Zugänge“), möglichst auf einen Unterordner beschränkt. **Host**, **Port** und **Benutzer** übernehmen. Der Benutzer ist oft nicht der des Kundenmenüs. Unterstützt der Hoster SSH-Schlüssel, den öffentlichen Schlüssel dort hinterlegen; sonst „Passwort“. Ohne SFTP: Typ **FTPS**. Als **Zielordner** den Ordner des Webspace mit einem Unterordner für Rundgänge eintragen, z. B. `/htdocs/rundgaenge`. Die Anwendung legt ihn an, wenn die Rechte reichen.

## Ziel in der Anwendung speichern

1. Felder ausfüllen: Name, Host, Port, Benutzer, **Zielordner**, **öffentliche Adresse** dieses Ordners. Die Adresse muss genau dieser Ordner sein, Weiterleitungen gelten als Fehler.
2. **„Verbindung testen“**. Beim ersten Mal den **Fingerabdruck** mit dem aus Schritt A5 vergleichen und bestätigen. Erst danach meldet sich der Dienst am Server an.
3. Der Test schreibt eine Datei, ruft sie über die öffentliche Adresse ab und löscht sie. Erst dann **„Ziel speichern“**.

Der Test speichert die Felder, auch beim Bearbeiten. Ein neues Ziel nimmt **„Abbrechen“** wieder weg. Passwörter und Schlüssel liegen verschlüsselt auf dem Server und erscheinen nie wieder im Browser. Wer Host oder Typ ändert, gibt sie neu ein, und der Fingerabdruck wird neu bestätigt.

![Veröffentlichungsziele mit Formular](../bilder/screens/15-ziele.jpg)

## Im Rundgang verwenden

**„Teilen und exportieren“ → „Auf Webserver hochladen“**: Ziel und Unterordner wählen, **„Bei jedem Veröffentlichen automatisch aktualisieren“** eingeschaltet lassen. QR-Code und Adresse stehen darunter.

**„Jetzt hochladen“** läuft im Hintergrund weiter, der Dialog darf zu. Das Protokoll zeigt jede Datei, **„Abbrechen“** stoppt nach der aktuellen Datei. Es werden nur geänderte Dateien übertragen, nicht mehr gebrauchte entfernt.

Der Dienst löscht und überschreibt nur, was er selbst an genau diesem Ort abgelegt hat:

- **Ordner gibt es schon:** Der erste Upload stoppt, ohne etwas zu ändern. Anderen Unterordner wählen, oder **„Vorhandenen Ordner überschreiben“** ankreuzen. Gleichnamige Dateien werden dann ersetzt; was sonst im Ordner liegt, bleibt auch beim späteren Löschen stehen.
- **Ziel geändert** (Host, Port, Zielordner): Am neuen Ort beginnt alles neu. Am alten Ort löscht der Dienst nichts, dort bleibt die Kopie liegen und muss von Hand entfernt werden.
- **Unterordner belegt:** Liegen dort noch Dateien eines anderen Rundgangs, stoppt der Upload.

**Zurücknehmen und Papierkorb:** Die Kopie auf dem Webserver bleibt online, außer Sie setzen im Dialog den Haken **„Auch vom Webserver löschen“**. **„Beim Zurücknehmen vorschlagen, auch vom Webserver zu löschen“** setzt diesen Haken nur vor, im Papierkorb-Dialog ist er immer aus. Wiederherstellen bringt gelöschte Dateien nicht zurück; dafür erneut veröffentlichen und hochladen. Ein laufender Upload endet beim Zurücknehmen in jedem Fall.

Wird der Dienst während eines Laufs neu gestartet, steht der Lauf als **abgebrochen** im Protokoll und setzt sich nicht von selbst fort. **„Jetzt hochladen“** holt ihn nach. Scheitert das Löschen oder bricht es ab, sagt der Dialog das, und **„Vom Webserver löschen“** versucht es erneut. Wurden auf dem Webserver Dateien von Hand gelöscht, hilft **„Alle Dateien neu übertragen“**.

![Upload je Rundgang](../bilder/screens/14-teilen-webserver.jpg)

## Andere Zieltypen

- **FTPS** (explizites TLS, Port 21): Der Server braucht ein gültiges Zertifikat für den eingetragenen Host. Trägt das Zertifikat des Hosters einen anderen Namen, diesen Namen als Host verwenden.
- **S3-kompatibel** (AWS, Hetzner, IONOS, MinIO): Schlüssel mit Schreib- und Listenrecht auf den einen Bucket; Bucket öffentlich lesbar oder über CDN. Ohne Listenrecht lässt sich nicht sicher prüfen, ob ein Ordner frei ist; der erste Upload verlangt dann die Bestätigung. **Region** steht beim Anbieter. Der Dienst nutzt Adressen im Pfad-Stil (`https://ENDPUNKT/BUCKET/…`). Dateien bleiben privat, wenn der Bucket nicht öffentlich lesbar ist, dann scheitert der Test am Abruf.
- **WebDAV** (Nextcloud, Synology): App-Passwort statt Kontopasswort; nur, wenn der Ordner öffentlich per Web ausgeliefert wird. Leere Ordner bleiben beim Löschen stehen, weil ein Löschen des Ordners auch fremde Dateien darin träfe.
- Endpunkt und WebDAV-Adresse müssen mit `https` beginnen.
- Link-Local-Adressen (`169.254.…`, `fe80:…`) sind bei allen Zielen und öffentlichen Adressen gesperrt, auch wenn ein Name dorthin zeigt. Dort liegen Metadaten-Dienste von Cloud-Servern.
- Unverschlüsseltes FTP wird bewusst nicht angeboten.

## Häufige Probleme

| Meldung | Lösung |
|---|---|
| Fingerabdruck geändert | Server neu installiert? Sonst möglicher Angriff – nicht bestätigen, Administrator fragen. Uploads bleiben bis dahin gesperrt |
| Zertifikat nicht vertrauenswürdig | Abgelaufen, selbst signiert oder falscher Hostname. Beim Hoster den richtigen Namen erfragen |
| Das Ziel leitet weiter | Adresse aus dem Browser nach dem Aufruf übernehmen, meist fehlt `https` oder `www` |
| Unterordner gehört schon zu einem Rundgang, oder dort liegen noch dessen Dateien | Jeder Rundgang braucht je Ziel einen eigenen Unterordner. Zog der andere Rundgang um, erst ihn hochladen, das räumt den alten Ordner |
| Den Ordner gibt es am Ziel schon | Siehe oben: anderen Unterordner wählen oder Überschreiben bestätigen |
| Das Ziel zeigt inzwischen auf einen anderen Ort | Die Kopie am alten Ort liegt noch dort. Von Hand löschen, oder das Ziel zurückstellen und löschen |
| Datei nicht löschbar (550) | Rechte im Zielordner prüfen, dann „Vom Webserver löschen“ |
| Zugangsdaten nicht lesbar | `SECRET_KEY` wurde geändert. Passwort neu eingeben |
| Keine Schreibrechte | Besitzer und Rechte des Zielordners (Schritt A1) |
| Testdatei nicht abrufbar | Öffentliche Adresse passt nicht zum Zielordner |
