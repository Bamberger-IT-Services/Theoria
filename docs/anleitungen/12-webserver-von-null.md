---
titel: Noch keinen Webserver? So kommt Ihr Rundgang ins Internet
app-hilfe-id: webserver-von-null
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-12-03
---

# Noch keinen Webserver? So kommt Ihr Rundgang ins Internet

Wofür: Ihr Rundgang ist fertig, aber Sie haben weder eine Website noch einen Server. Diese Anleitung führt Sie von null bis zum fertigen Link. IT-Kenntnisse brauchen Sie nicht, nur etwas Zeit für die einmalige Einrichtung (rechnen Sie mit ein bis zwei Stunden, die Wartezeit des Anbieters nicht eingerechnet).

## In einer Minute erklärt

Ein veröffentlichter Rundgang besteht aus Dateien: Bildern und ein paar Seiten. Damit andere ihn sehen können, müssen diese Dateien auf einem Computer liegen, der rund um die Uhr im Internet erreichbar ist. Das ist ein **Webserver**. Den Platz darauf können Sie bei einem Anbieter mieten, man nennt ihn **Webspace**. Das ist die einfachste Lösung, und sie kostet bei den üblichen Anbietern meist nur wenige Euro im Monat. Aktuelle Preise nennt der Anbieter.

Der Rundgang bleibt dabei Ihr Eigentum: Die Dateien liegen auf Ihrem Webspace und laufen dort auch weiter, wenn diese Anwendung gerade nicht läuft.

## Welcher Weg passt zu Ihnen?

| Ihre Lage | Ihr Weg | Aufwand |
|---|---|---|
| Sie haben schon eine Website bei einem Anbieter, z. B. mit WordPress | **Weg 1:** den vorhandenen Webspace mitnutzen | klein |
| Sie haben noch nichts und wollen es möglichst einfach | **Weg 2:** Webspace mieten, siehe unten | einmalig 1 bis 2 Stunden |
| Die Anwendung läuft unter Helios oder mit mitinstalliertem Webserver. Die Oberfläche sagt Ihnen das unter „Auf Webserver hochladen“ | **Weg 3:** nichts einrichten. Nach dem Veröffentlichen funktionieren Link und Einbettungscode sofort ([Teilen und einbetten](05-teilen-einbetten.md)) | keiner |
| Sie haben einen eigenen Linux-Server und wollen Anwendung und Webserver gleich zusammen einrichten | **Weg 4:** [Eigenständig installieren, mit Webserver](13-installation-eigenstaendig.md). Ein Programm fragt alles und installiert den Webserver mit | gering bis mittel |
| Sie betreiben selbst einen Server und kennen sich aus | **Weg 5:** [eigener nginx-Server](06-paket-nginx.md) oder [Betrieb hinter dem Proxy](09-betrieb-proxy.md) | Administrator |

Bei Weg 1 und Weg 2 gehen Sie gleich vor. Bei Weg 1 überspringen Sie das Mieten und beginnen bei [Zugangsdaten anlegen](#zugangsdaten-anlegen).

Wenn Sie unsicher sind: Nehmen Sie Weg 2.

## Begriffe in einfachen Worten

| Begriff | Bedeutung |
|---|---|
| **Anbieter, Hoster** | Die Firma, bei der Sie Webspace mieten, z. B. IONOS, Strato oder all-inkl. |
| **Webspace** | Ihr gemieteter Platz auf dem Server des Anbieters. |
| **Domain** | Der Name Ihrer Website, z. B. `ihre-firma.de`. Eine **Subdomain** ist ein Untername, z. B. `rundgang.ihre-firma.de`. |
| **HTTPS, SSL-Zertifikat** | Die Verschlüsselung, die das Schloss in der Adresszeile zeigt. Ohne sie warnen Browser vor Ihrer Seite. |
| **SFTP, FTPS** | Zwei verschlüsselte Wege, Dateien auf den Webspace zu übertragen. Ihr Anbieter nennt mindestens einen davon. Das einfache „FTP“ ohne Verschlüsselung bietet die Anwendung bewusst nicht an. |
| **Zugangsdaten** | Servername, Benutzername und Passwort für diese Übertragung. |
| **Zielordner** | Der Ordner auf dem Webspace, in den die Rundgänge kommen. |
| **Öffentliche Adresse** | Die Adresse, unter der man diesen Ordner im Browser öffnet. |

## Webspace mieten (Weg 2)

### 1. Passenden Tarif wählen

Vergleichen Sie die Tarife des Anbieters. Ihr Rundgang ist eine einfache, statische Website. Ein sehr kleines Paket reicht deshalb meist. Diese Punkte müssen im Tarif stehen:

- **SFTP oder FTPS** als Zugang. Zu finden unter „Leistungen“, „Technische Daten“ oder „Zugang“. Auch „SSH“ oder „FTP über TLS“ bedeutet dasselbe.
- **Kostenloses SSL-Zertifikat** (HTTPS), oft „Let's Encrypt“ genannt.
- Eine **eigene Domain** oder die Möglichkeit, eine **Subdomain** anzulegen.
- **Genug Speicherplatz.** Panoramabilder sind groß. Wie viel Platz ein Rundgang braucht, sehen Sie an der Größe seiner ZIP-Datei, die Sie unter **„Teilen und exportieren“ → „Paket herunterladen“** erhalten. Für mehrere Rundgänge brauchen Sie ein Vielfaches davon.

Das brauchen Sie **nicht**: PHP, eine Datenbank, WordPress, E-Mail-Postfächer.

### 2. Domain festlegen

Wählen Sie im Kundenmenü eine Domain, die Sie schon haben, oder bestellen Sie eine neue. Für Rundgänge ist eine Subdomain hübsch, z. B. `rundgang.ihre-firma.de`. Sie können sie später auch ändern, bereits verschickte Links funktionieren dann aber nicht mehr.

### 3. HTTPS einschalten

Suchen Sie im Kundenmenü nach „SSL“, „Zertifikat“ oder „HTTPS“ und aktivieren Sie es für Ihre Domain. Bis es gilt, kann es von wenigen Minuten bis zu einigen Stunden dauern.

Prüfen Sie es: Öffnen Sie `https://ihre-domain.de` im Browser. Es erscheint eine Platzhalterseite des Anbieters, und die Adresszeile zeigt ein Schloss. Erst dann geht es weiter.

## Zugangsdaten anlegen

Suchen Sie im Kundenmenü nach **„FTP“**, **„SFTP“**, **„SSH“** oder **„Zugänge“**. Die Bezeichnung ist je Anbieter anders. Legen Sie einen neuen Zugang an, wenn der Anbieter das verlangt. Wenn Sie wählen können, beschränken Sie ihn auf einen Unterordner nur für die Rundgänge.

Schreiben Sie sich diese fünf Angaben auf. Sie brauchen sie gleich:

| Angabe | Beispiel | Wo Sie es später eintragen |
|---|---|---|
| **Servername** (Host) | `ssh.ihr-anbieter.de` oder `ftp.ihre-domain.de` | Feld „Host“ |
| **Port** | `22` bei SFTP, `21` bei FTPS | Feld „Port“ |
| **Benutzername** | `u12345` | Feld „Benutzer“ |
| **Passwort** | vergeben Sie selbst | Feld „Passwort“, wird verschlüsselt gespeichert |
| **Ordner des Webspace**, der öffentlich ausgeliefert wird | `/htdocs`, `/public_html`, `/httpdocs` oder `/www` | Teil des Feldes „Zielordner“ |

Der Benutzername ist oft **nicht** derselbe wie beim Login ins Kundenmenü. Nehmen Sie den des FTP- oder SFTP-Zugangs.

Legen Sie jetzt den Ordner fest, in den die Rundgänge kommen. Ein guter Name ist `rundgaenge`. Mit dem Ordner des Webspace davor ergibt das z. B. `/htdocs/rundgaenge`. Die Adresse im Browser lautet dann `https://rundgang.ihre-firma.de/rundgaenge`. Das ist später Ihre **öffentliche Adresse**. Ihr Anbieter zeigt Ihnen, welcher Ordner zu welcher Domain gehört. Haben Sie die Domain auf einen Unterordner gelegt, z. B. `/htdocs/rundgang`, dann zeigt `https://rundgang.ihre-firma.de` genau auf diesen Ordner, und Ihre Rundgänge liegen darin.

## Rundgang hochladen

Sie haben zwei Möglichkeiten:

| | A · Von Hand | B · Automatisch aus der Anwendung |
|---|---|---|
| Sie brauchen | Ein Programm für Dateiübertragung (FileZilla, kostenlos) | Nichts weiter, aber einmal das Ziel einrichten |
| Bei Änderungen | Neu exportieren und Dateien ersetzen | Passiert beim Veröffentlichen von selbst |
| Gut, wenn | Sie es einmal sehen wollen oder nur einen Rundgang haben | Sie mehrere Rundgänge pflegen |

Beide funktionieren auf demselben Webspace. Sie können mit A beginnen und später zu B wechseln, wählen Sie dann aber einen anderen Unterordner oder löschen Sie die Dateien vorher.

### A · Von Hand mit FileZilla

1. **FileZilla Client** von der Seite des Herstellers herunterladen und installieren.
2. In der Anwendung **„Teilen und exportieren“ → „Paket herunterladen“ → „Statische Website (ZIP)“ → „ZIP herunterladen“**. Dann die ZIP-Datei auf Ihrem Rechner **entpacken** (Windows: Rechtsklick, „Alle extrahieren“; Mac: Doppelklick). Es entsteht ein Ordner.
3. In FileZilla oben die vier Felder ausfüllen: **Server** (Host), **Benutzername**, **Passwort**, **Port**. Bei SFTP beim Server `sftp://` davorsetzen, z. B. `sftp://ssh.ihr-anbieter.de`. Bei FTPS nur den Servernamen, FileZilla fragt nach TLS. Dann **„Verbinden“**.
4. Es erscheint eine Frage nach einem **Fingerabdruck** oder **Zertifikat**. Das ist normal beim ersten Mal. Zeigt Ihr Anbieter denselben Fingerabdruck an (meist in der Hilfe zum FTP-Zugang), bestätigen Sie mit **OK**. Weicht er ab oder nennt Ihr Anbieter keinen, fragen Sie beim Support nach, bevor Sie bestätigen.
5. **Versteckte Dateien einschalten:** Menü **Server → „Versteckte Dateien anzeigen“**. Sonst fehlt die Datei `.htaccess`, die Sicherheitseinstellungen enthält.
6. FileZilla zeigt zwei Spalten: links Ihren Rechner, rechts den Webspace. Rechts in den Ordner wechseln, den Sie oben notiert haben (z. B. `/htdocs`). Dort mit Rechtsklick **„Verzeichnis erstellen“** einen Ordner `rundgaenge` anlegen, dann hineinwechseln.
7. Links in den entpackten Ordner wechseln und **alle Dateien darin** (nicht den Ordner selbst) mit der Maus nach rechts ziehen. Warten Sie, bis unten in der Liste alles unter „Erfolgreiche Übertragungen“ steht.

   Der Rundgang liegt dann direkt im Ordner `rundgaenge`, und `index.html` liegt dort ganz oben.
8. Im Browser `https://ihre-domain.de/rundgaenge/` aufrufen. Der Rundgang erscheint.

Mehr Hintergrund und Hilfe bei Fehlern: [Exportpaket bei einem Webhoster hochladen](07-paket-webhosting.md).

### B · Automatisch aus der Anwendung

1. In der Anwendung **„Teilen und exportieren“ → „Auf Webserver hochladen“ → „Ziel einrichten“**.
2. Typ wählen: **SFTP**, wenn Ihr Anbieter SFTP nennt, sonst **FTPS**.
3. Die Felder ausfüllen. Ihr Notizzettel von oben hilft Ihnen:

   | Feld in der Anwendung | Was Sie eintragen | Beispiel |
   |---|---|---|
   | Name | Ein Name für Sie | `Mein Webspace` |
   | Host | Der Servername | `ssh.ihr-anbieter.de` |
   | Port | 22 bei SFTP, 21 bei FTPS | `22` |
   | Benutzer | Benutzername des FTP-/SFTP-Zugangs | `u12345` |
   | Zielordner auf dem Server | Ordner des Webspace mit Ordner für Rundgänge, mit `/` am Anfang | `/htdocs/rundgaenge` |
   | Öffentliche Adresse dieses Ordners | So öffnet man den Ordner im Browser, mit `https://`, ohne `/` am Ende | `https://rundgang.ihre-firma.de/rundgaenge` |
   | Passwort | Das Passwort des Zugangs | |

   Der Zielordner muss nicht vorher existieren: Die Anwendung legt ihn an, wenn die Rechte reichen.

4. **„Verbindung testen“**. Beim ersten Mal erscheint ein **Fingerabdruck** des Servers. Vergleichen Sie ihn mit den Angaben Ihres Anbieters und bestätigen Sie ihn nur, wenn beide gleich sind. Erst danach meldet sich die Anwendung am Server an.

   Der Test legt eine Testdatei an, ruft sie über die öffentliche Adresse ab und löscht sie wieder. Klappt das, steht dort „Verbindung erfolgreich“. Dann **„Ziel speichern“**.
5. Zurück im Rundgang unter **„Auf Webserver hochladen“**: Ziel wählen, **„Jetzt hochladen“**. Die Anwendung überträgt alle Dateien und zeigt ein Protokoll. Der Dialog darf währenddessen zu bleiben.
6. Link und QR-Code stehen darunter. Bei **„Bei jedem Veröffentlichen automatisch aktualisieren“** haken Sie an, dass künftige Änderungen von selbst hochgeladen werden.

Die Übertragung läuft vom Server der Anwendung aus, nicht von Ihrem Rechner. Ihr Anbieter muss Verbindungen von dort zulassen. Das ist fast immer der Fall. Alle Einzelheiten: [Webserver für den direkten Upload einrichten](08-ziel-sftp.md).

## Kontrolle: läuft alles?

- Öffnen Sie die Adresse des Rundgangs am **Handy mit mobilem Netz** (nicht im WLAN). So sehen Sie, was Besucher sehen.
- Prüfen Sie: Panorama lädt, Hotspots reagieren, kein Browserhinweis auf eine unsichere Verbindung.
- Wenn Sie den Rundgang in eine Website einbinden wollen: [Teilen und einbetten](05-teilen-einbetten.md). Dort steht auch, wie Sie die Domain Ihrer Website freigeben.

## Wenn etwas nicht klappt

| Das passiert | Das ist meist der Grund | Das hilft |
|---|---|---|
| Verbinden schlägt fehl oder dauert ewig | Servername oder Port falsch, oder der Zugang ist noch nicht freigeschaltet | Servername und Port noch einmal aus dem Kundenmenü übernehmen. Manche Anbieter schalten neue Zugänge erst nach einigen Minuten frei |
| „Anmeldung abgelehnt“ | Benutzername oder Passwort falsch | Beides aus dem Kundenmenü neu kopieren. Oft ist es ein eigener FTP-Benutzer, nicht Ihr Kundenkonto |
| „Name nicht auflösbar“ | Der Servername ist falsch geschrieben, oder die Domain ist noch ganz neu | Schreibweise prüfen, bei neuen Domains einige Stunden warten |
| „Zertifikat nicht vertrauenswürdig“ (nur FTPS) | Der Servername passt nicht zum Zertifikat | Den Servernamen verwenden, den der Anbieter für FTPS nennt |
| „Ordner nicht anlegbar“ oder „Datei nicht schreibbar“ | Der Zielordner liegt außerhalb dessen, was der Zugang darf | Den Ordner so wählen, wie ihn der Anbieter für den Zugang nennt, z. B. mit `/htdocs` davor |
| „Testdatei nicht abrufbar“ oder „Das Ziel leitet weiter“ | Die öffentliche Adresse passt nicht zum Zielordner, oder HTTPS ist noch nicht aktiv | Adresse in den Browser kopieren. Meist fehlt `https://` oder `www.`. Dann die Adresse nehmen, die der Browser nach dem Aufruf zeigt |
| Die Seite zeigt „404“ oder „Nicht gefunden“ | Dateien liegen in einem anderen Ordner als erwartet | `index.html` muss direkt im Rundgangsordner liegen, nicht in einem weiteren Unterordner |
| Die Seite zeigt „403“ oder „Verboten“ | Ordnerrechte | Beim Anbieter oder in FileZilla (Rechtsklick → Dateiberechtigungen) Ordner auf 755, Dateien auf 644 setzen |
| Die Seite lädt, aber Bilder fehlen | Upload unvollständig | Erneut hochladen, in FileZilla auf „fehlgeschlagene Übertragungen“ achten |
| Fehler 500 | Der Anbieter erlaubt eine Zeile der `.htaccess` nicht | In der `.htaccess` die Zeile `Options -Indexes` löschen |
| Browser warnt vor unsicherer Seite | HTTPS ist nicht aktiv | Zertifikat im Kundenmenü einschalten und kurz warten |

Hilft nichts davon: Notieren Sie die Meldung in der Anwendung wörtlich (ohne Passwörter) und fragen Sie den Support Ihres Anbieters. Er kann den Zugang und die Ordner prüfen.

## Wie geht es weiter?

- Änderungen am Rundgang: bei Weg B einfach wieder **„Veröffentlichen“**. Bei Weg A neu exportieren und die Dateien ersetzen.
- Rundgang offline nehmen: bei Weg B im Dialog „Zurücknehmen“ den Haken **„Auch vom Webserver löschen“** setzen. Bei Weg A den Ordner mit FileZilla löschen.
- Mehrere Rundgänge: jeder bekommt je Ziel einen eigenen Unterordner.
