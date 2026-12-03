---
titel: Noch keinen Webserver? So kommt dein Rundgang ins Internet
app-hilfe-id: webserver-von-null
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-12-03
---

# Noch keinen Webserver? So kommt dein Rundgang ins Internet

Wofür: Dein Rundgang ist fertig, aber du hast weder eine Website noch einen Server. Diese Anleitung führt dich von null bis zum fertigen Link. IT-Kenntnisse brauchst du nicht, nur etwas Zeit für die einmalige Einrichtung (rechne mit ein bis zwei Stunden, die Wartezeit des Anbieters nicht eingerechnet).

## In einer Minute erklärt

Ein veröffentlichter Rundgang besteht aus Dateien: Bildern und ein paar Seiten. Damit andere ihn sehen können, müssen diese Dateien auf einem Computer liegen, der rund um die Uhr im Internet erreichbar ist. Das ist ein **Webserver**. Den Platz darauf kannst du bei einem Anbieter mieten, man nennt ihn **Webspace**. Das ist die einfachste Lösung, und sie kostet bei den üblichen Anbietern meist nur wenige Euro im Monat. Aktuelle Preise nennt der Anbieter.

Der Rundgang bleibt dabei dein Eigentum: Die Dateien liegen auf deinem Webspace und laufen dort auch weiter, wenn diese Anwendung gerade nicht läuft.

## Welcher Weg passt zu dir?

| Deine Lage | Dein Weg | Aufwand |
|---|---|---|
| Du hast schon eine Website bei einem Anbieter, z. B. mit WordPress | **Weg 1:** den vorhandenen Webspace mitnutzen | klein |
| Du hast noch nichts und willst es möglichst einfach | **Weg 2:** Webspace mieten, siehe unten | einmalig 1 bis 2 Stunden |
| Die Anwendung läuft unter Helios oder mit mitinstalliertem Webserver. Die Oberfläche sagt dir das unter „Auf Webserver hochladen“ | **Weg 3:** nichts einrichten. Nach dem Veröffentlichen funktionieren Link und Einbettungscode sofort ([Teilen und einbetten](05-teilen-einbetten.md)) | keiner |
| Du hast einen eigenen Linux-Server und willst Anwendung und Webserver gleich zusammen einrichten | **Weg 4:** [Eigenständig installieren, mit Webserver](13-installation-eigenstaendig.md). Ein Programm fragt alles und installiert den Webserver mit | gering bis mittel |
| Du betreibst selbst einen Server und kennst dich aus | **Weg 5:** [eigener nginx-Server](06-paket-nginx.md) oder [Betrieb hinter dem Proxy](09-betrieb-proxy.md) | Administrator |

Bei Weg 1 und Weg 2 gehst du gleich vor. Bei Weg 1 überspringst du das Mieten und beginnst bei [Zugangsdaten anlegen](#zugangsdaten-anlegen).

Wenn du unsicher bist: Nimm Weg 2.

## Begriffe in einfachen Worten

| Begriff | Bedeutung |
|---|---|
| **Anbieter, Hoster** | Die Firma, bei der du Webspace mietest, z. B. IONOS, Strato oder all-inkl. |
| **Webspace** | Dein gemieteter Platz auf dem Server des Anbieters. |
| **Domain** | Der Name deiner Website, z. B. `deine-firma.de`. Eine **Subdomain** ist ein Untername, z. B. `rundgang.deine-firma.de`. |
| **HTTPS, SSL-Zertifikat** | Die Verschlüsselung, die das Schloss in der Adresszeile zeigt. Ohne sie warnen Browser vor deiner Seite. |
| **SFTP, FTPS** | Zwei verschlüsselte Wege, Dateien auf den Webspace zu übertragen. Dein Anbieter nennt mindestens einen davon. Das einfache „FTP“ ohne Verschlüsselung bietet die Anwendung bewusst nicht an. |
| **Zugangsdaten** | Servername, Benutzername und Passwort für diese Übertragung. |
| **Zielordner** | Der Ordner auf dem Webspace, in den die Rundgänge kommen. |
| **Öffentliche Adresse** | Die Adresse, unter der man diesen Ordner im Browser öffnet. |

## Webspace mieten (Weg 2)

### 1. Passenden Tarif wählen

Vergleiche die Tarife des Anbieters. Dein Rundgang ist eine einfache, statische Website. Ein sehr kleines Paket reicht deshalb meist. Diese Punkte müssen im Tarif stehen:

- **SFTP oder FTPS** als Zugang. Zu finden unter „Leistungen“, „Technische Daten“ oder „Zugang“. Auch „SSH“ oder „FTP über TLS“ bedeutet dasselbe.
- **Kostenloses SSL-Zertifikat** (HTTPS), oft „Let's Encrypt“ genannt.
- Eine **eigene Domain** oder die Möglichkeit, eine **Subdomain** anzulegen.
- **Genug Speicherplatz.** Panoramabilder sind groß. Wie viel Platz ein Rundgang braucht, siehst du an der Größe seiner ZIP-Datei, die du unter **„Teilen und exportieren“ → „Paket herunterladen“** erhältst. Für mehrere Rundgänge brauchst du ein Vielfaches davon.

Das brauchst du **nicht**: PHP, eine Datenbank, WordPress, E-Mail-Postfächer.

### 2. Domain festlegen

Wähle im Kundenmenü eine Domain, die du schon hast, oder bestelle eine neue. Für Rundgänge ist eine Subdomain hübsch, z. B. `rundgang.deine-firma.de`. Du kannst sie später auch ändern, bereits verschickte Links funktionieren dann aber nicht mehr.

### 3. HTTPS einschalten

Suche im Kundenmenü nach „SSL“, „Zertifikat“ oder „HTTPS“ und aktiviere es für deine Domain. Bis es gilt, kann es von wenigen Minuten bis zu einigen Stunden dauern.

Prüfe es: Öffne `https://deine-domain.de` im Browser. Es erscheint eine Platzhalterseite des Anbieters, und die Adresszeile zeigt ein Schloss. Erst dann geht es weiter.

## Zugangsdaten anlegen

Suche im Kundenmenü nach **„FTP“**, **„SFTP“**, **„SSH“** oder **„Zugänge“**. Die Bezeichnung ist je Anbieter anders. Lege einen neuen Zugang an, wenn der Anbieter das verlangt. Wenn du wählen kannst, beschränke ihn auf einen Unterordner nur für die Rundgänge.

Schreibe dir diese fünf Angaben auf. Du brauchst sie gleich:

| Angabe | Beispiel | Wo du es später einträgst |
|---|---|---|
| **Servername** (Host) | `ssh.dein-anbieter.de` oder `ftp.deine-domain.de` | Feld „Host“ |
| **Port** | `22` bei SFTP, `21` bei FTPS | Feld „Port“ |
| **Benutzername** | `u12345` | Feld „Benutzer“ |
| **Passwort** | vergibst du selbst | Feld „Passwort“, wird verschlüsselt gespeichert |
| **Ordner des Webspace**, der öffentlich ausgeliefert wird | `/htdocs`, `/public_html`, `/httpdocs` oder `/www` | Teil des Feldes „Zielordner“ |

Der Benutzername ist oft **nicht** derselbe wie beim Login ins Kundenmenü. Nimm den des FTP- oder SFTP-Zugangs.

Lege jetzt den Ordner fest, in den die Rundgänge kommen. Ein guter Name ist `rundgaenge`. Mit dem Ordner des Webspace davor ergibt das z. B. `/htdocs/rundgaenge`. Die Adresse im Browser lautet dann `https://rundgang.deine-firma.de/rundgaenge`. Das ist später deine **öffentliche Adresse**. Dein Anbieter zeigt dir, welcher Ordner zu welcher Domain gehört. Hast du die Domain auf einen Unterordner gelegt, z. B. `/htdocs/rundgang`, dann zeigt `https://rundgang.deine-firma.de` genau auf diesen Ordner, und deine Rundgänge liegen darin.

## Rundgang hochladen

Du hast zwei Möglichkeiten:

| | A · Von Hand | B · Automatisch aus der Anwendung |
|---|---|---|
| Du brauchst | Ein Programm für Dateiübertragung (FileZilla, kostenlos) | Nichts weiter, aber einmal das Ziel einrichten |
| Bei Änderungen | Neu exportieren und Dateien ersetzen | Passiert beim Veröffentlichen von selbst |
| Gut, wenn | du es einmal sehen willst oder nur einen Rundgang hast | du mehrere Rundgänge pflegst |

Beide funktionieren auf demselben Webspace. Du kannst mit A beginnen und später zu B wechseln, wähle dann aber einen anderen Unterordner oder lösche die Dateien vorher.

### A · Von Hand mit FileZilla

1. **FileZilla Client** von der Seite des Herstellers herunterladen und installieren.
2. In der Anwendung **„Teilen und exportieren“ → „Paket herunterladen“ → „Statische Website (ZIP)“ → „ZIP herunterladen“**. Dann die ZIP-Datei auf deinem Rechner **entpacken** (Windows: Rechtsklick, „Alle extrahieren“; Mac: Doppelklick). Es entsteht ein Ordner.
3. In FileZilla oben die vier Felder ausfüllen: **Server** (Host), **Benutzername**, **Passwort**, **Port**. Bei SFTP beim Server `sftp://` davorsetzen, z. B. `sftp://ssh.dein-anbieter.de`. Bei FTPS nur den Servernamen, FileZilla fragt nach TLS. Dann **„Verbinden“**.
4. Es erscheint eine Frage nach einem **Fingerabdruck** oder **Zertifikat**. Das ist normal beim ersten Mal. Zeigt dein Anbieter denselben Fingerabdruck an (meist in der Hilfe zum FTP-Zugang), bestätige mit **OK**. Weicht er ab oder nennt dein Anbieter keinen, frage beim Support nach, bevor du bestätigst.
5. **Versteckte Dateien einschalten:** Menü **Server → „Versteckte Dateien anzeigen“**. Sonst fehlt die Datei `.htaccess`, die Sicherheitseinstellungen enthält.
6. FileZilla zeigt zwei Spalten: links deinen Rechner, rechts den Webspace. Rechts in den Ordner wechseln, den du oben notiert hast (z. B. `/htdocs`). Dort mit Rechtsklick **„Verzeichnis erstellen“** einen Ordner `rundgaenge` anlegen, dann hineinwechseln.
7. Links in den entpackten Ordner wechseln und **alle Dateien darin** (nicht den Ordner selbst) mit der Maus nach rechts ziehen. Warte, bis unten in der Liste alles unter „Erfolgreiche Übertragungen“ steht.

   Der Rundgang liegt dann direkt im Ordner `rundgaenge`, und `index.html` liegt dort ganz oben.
8. Im Browser `https://deine-domain.de/rundgaenge/` aufrufen. Der Rundgang erscheint.

Mehr Hintergrund und Hilfe bei Fehlern: [Exportpaket bei einem Webhoster hochladen](07-paket-webhosting.md).

### B · Automatisch aus der Anwendung

1. In der Anwendung **„Teilen und exportieren“ → „Auf Webserver hochladen“ → „Ziel einrichten“**.
2. Typ wählen: **SFTP**, wenn dein Anbieter SFTP nennt, sonst **FTPS**.
3. Die Felder ausfüllen. Dein Notizzettel von oben hilft dir:

   | Feld in der Anwendung | Was du einträgst | Beispiel |
   |---|---|---|
   | Name | Ein Name für dich | `Mein Webspace` |
   | Host | Der Servername | `ssh.dein-anbieter.de` |
   | Port | 22 bei SFTP, 21 bei FTPS | `22` |
   | Benutzer | Benutzername des FTP-/SFTP-Zugangs | `u12345` |
   | Zielordner auf dem Server | Ordner des Webspace mit Ordner für Rundgänge, mit `/` am Anfang | `/htdocs/rundgaenge` |
   | Öffentliche Adresse dieses Ordners | So öffnet man den Ordner im Browser, mit `https://`, ohne `/` am Ende | `https://rundgang.deine-firma.de/rundgaenge` |
   | Passwort | Das Passwort des Zugangs | |

   Der Zielordner muss nicht vorher existieren: Die Anwendung legt ihn an, wenn die Rechte reichen.

4. **„Verbindung testen“**. Beim ersten Mal erscheint ein **Fingerabdruck** des Servers. Vergleiche ihn mit den Angaben deines Anbieters und bestätige ihn nur, wenn beide gleich sind. Erst danach meldet sich die Anwendung am Server an.

   Der Test legt eine Testdatei an, ruft sie über die öffentliche Adresse ab und löscht sie wieder. Klappt das, steht dort „Verbindung erfolgreich“. Dann **„Ziel speichern“**.
5. Zurück im Rundgang unter **„Auf Webserver hochladen“**: Ziel wählen, **„Jetzt hochladen“**. Die Anwendung überträgt alle Dateien und zeigt ein Protokoll. Der Dialog darf währenddessen zu bleiben.
6. Link und QR-Code stehen darunter. Bei **„Bei jedem Veröffentlichen automatisch aktualisieren“** hakst du an, dass künftige Änderungen von selbst hochgeladen werden.

Die Übertragung läuft vom Server der Anwendung aus, nicht von deinem Rechner. Dein Anbieter muss Verbindungen von dort zulassen. Das ist fast immer der Fall. Alle Einzelheiten: [Webserver für den direkten Upload einrichten](08-ziel-sftp.md).

## Kontrolle: läuft alles?

- Öffne die Adresse des Rundgangs am **Handy mit mobilem Netz** (nicht im WLAN). So siehst du, was Besucher sehen.
- Prüfe: Panorama lädt, Hotspots reagieren, kein Browserhinweis auf eine unsichere Verbindung.
- Wenn du den Rundgang in eine Website einbinden willst: [Teilen und einbetten](05-teilen-einbetten.md). Dort steht auch, wie du die Domain deiner Website freigibst.

## Anfragen von Interessenten

Ein einfacher Webspace kann keine Formulare speichern. Wähle im Reiter **„Paket herunterladen“** beim Anfrageformular deshalb **„E-Mail-Link statt Formular“** und gib die E-Mail-Adresse an, die Interessenten erreichen soll. Sie steht im Paket und ist damit öffentlich sichtbar. Die Einstellung gilt für heruntergeladene Pakete und für den automatischen Upload.

## Wenn etwas nicht klappt

| Das passiert | Das ist meist der Grund | Das hilft |
|---|---|---|
| Verbinden schlägt fehl oder dauert ewig | Servername oder Port falsch, oder der Zugang ist noch nicht freigeschaltet | Servername und Port noch einmal aus dem Kundenmenü übernehmen. Manche Anbieter schalten neue Zugänge erst nach einigen Minuten frei |
| „Anmeldung abgelehnt“ | Benutzername oder Passwort falsch | Beides aus dem Kundenmenü neu kopieren. Oft ist es ein eigener FTP-Benutzer, nicht dein Kundenkonto |
| „Name nicht auflösbar“ | Der Servername ist falsch geschrieben, oder die Domain ist noch ganz neu | Schreibweise prüfen, bei neuen Domains einige Stunden warten |
| „Zertifikat nicht vertrauenswürdig“ (nur FTPS) | Der Servername passt nicht zum Zertifikat | Den Servernamen verwenden, den der Anbieter für FTPS nennt |
| „Ordner nicht anlegbar“ oder „Datei nicht schreibbar“ | Der Zielordner liegt außerhalb dessen, was der Zugang darf | Den Ordner so wählen, wie ihn der Anbieter für den Zugang nennt, z. B. mit `/htdocs` davor |
| „Testdatei nicht abrufbar“ oder „Das Ziel leitet weiter“ | Die öffentliche Adresse passt nicht zum Zielordner, oder HTTPS ist noch nicht aktiv | Adresse in den Browser kopieren. Meist fehlt `https://` oder `www.`. Dann die Adresse nehmen, die der Browser nach dem Aufruf zeigt |
| Die Seite zeigt „404“ oder „Nicht gefunden“ | Dateien liegen in einem anderen Ordner als erwartet | `index.html` muss direkt im Rundgangsordner liegen, nicht in einem weiteren Unterordner |
| Die Seite zeigt „403“ oder „Verboten“ | Ordnerrechte | Beim Anbieter oder in FileZilla (Rechtsklick → Dateiberechtigungen) Ordner auf 755, Dateien auf 644 setzen |
| Die Seite lädt, aber Bilder fehlen | Upload unvollständig | Erneut hochladen, in FileZilla auf „fehlgeschlagene Übertragungen“ achten |
| Fehler 500 | Der Anbieter erlaubt eine Zeile der `.htaccess` nicht | In der `.htaccess` die Zeile `Options -Indexes` löschen |
| Browser warnt vor unsicherer Seite | HTTPS ist nicht aktiv | Zertifikat im Kundenmenü einschalten und kurz warten |

Hilft nichts davon: Notiere die Meldung in der Anwendung wörtlich (ohne Passwörter) und frage den Support deines Anbieters. Er kann den Zugang und die Ordner prüfen.

## Wie geht es weiter?

- Änderungen am Rundgang: bei Weg B einfach wieder **„Veröffentlichen“**. Bei Weg A neu exportieren und die Dateien ersetzen.
- Rundgang offline nehmen: bei Weg B im Dialog „Zurücknehmen“ den Haken **„Auch vom Webserver löschen“** setzen. Bei Weg A den Ordner mit FileZilla löschen.
- Mehrere Rundgänge: jeder bekommt je Ziel einen eigenen Unterordner.
