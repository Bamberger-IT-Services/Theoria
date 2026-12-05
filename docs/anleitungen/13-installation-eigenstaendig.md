---
titel: Eigenständig installieren, mit Webserver
app-hilfe-id: installation-eigenstaendig
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-12-03
---

# Eigenständig installieren, mit Webserver

Wofür: Den Rundgang-Dienst ohne Helios auf einem eigenen Server betreiben, samt Webserver mit HTTPS. Das Installationsprogramm fragt alles Nötige und legt die Konfiguration selbst an. Sie müssen keine Datei von Hand bearbeiten.

Läuft der Dienst unter Helios, brauchen Sie diese Anleitung nicht. Helios liefert die Rundgänge dann selbst aus, die Oberfläche erkennt das und zeigt es an.

## Was passiert

Der Dienst liefert Rundgänge selbst aus. Für das Internet fehlt nur ein Webserver davor, der HTTPS spricht und sich um das Zertifikat kümmert. Das Programm installiert dafür auf Wunsch **Caddy** gleich mit. Sie geben eine Adresse an, Caddy holt sich das Zertifikat selbst und erneuert es.

Sie können den Webserver auch weglassen und einen eigenen Proxy verwenden, z. B. den Nginx Proxy Manager ([Betrieb hinter Nginx Proxy Manager](09-betrieb-proxy.md)).

## Das brauchen Sie

- Einen **Linux-Server** mit Internetanschluss (z. B. gemieteter virtueller Server), 2 GB Arbeitsspeicher und genug Platz für Ihre Panoramen. Sie brauchen einen Zugang per SSH.
- **Docker** mit dem Compose-Plugin. Anleitung des Herstellers: <https://docs.docker.com/engine/install/>
- Eine **Adresse** für die Rundgänge, z. B. `rundgang.ihre-firma.de`. Bei Ihrem Domain-Anbieter legen Sie einen **A-Eintrag** an, der auf die Adresse Ihres Servers zeigt. Dort heißt das Feld meist „DNS“ oder „Nameserver“. Ohne diesen Eintrag bekommt der Webserver kein Zertifikat.
- Die **Ports 80 und 443** des Servers müssen von außen erreichbar und frei sein. Läuft dort schon ein Webserver, nehmen Sie Weg 2 unten.

## Installieren

1. Per SSH auf dem Server anmelden und den Code holen:

   ```bash
   git clone <Adresse-des-Repositorys> rundgang
   cd rundgang
   ```

   Das Installationsprogramm ist ab Version 0.2.0 im Zweig `main`. Bis dahin hängen Sie `-b develop` an den Befehl an.

2. Das Programm starten:

   ```bash
   bash deploy/installieren.sh
   ```

3. Die Fragen beantworten. Mit Enter übernehmen Sie die Vorgabe in eckigen Klammern.

   | Frage | Antwort |
   |---|---|
   | **Webserver mitinstallieren?** | `j`, wenn auf dem Server noch kein Webserver läuft. Sonst `n` |
   | **Adresse für die Rundgänge** | z. B. `rundgang.ihre-firma.de`, ohne `https://` |
   | **E-Mail-Adresse** | Für Hinweise der Zertifizierungsstelle. Darf leer bleiben |
   | **Verwaltung: tunnel oder internet?** | `tunnel` ist am sichersten, die Verwaltung ist dann nur über eine SSH-Verbindung erreichbar. `internet` gibt ihr eine eigene Adresse mit Anmeldung |
   | **Nur diese Adressen zulassen** | Bei `internet`: Ihre Büro-Adresse oder Ihr VPN, z. B. `203.0.113.7`. Leer heißt: von überall, nur mit Passwort |

4. Warten. Beim ersten Mal baut das Programm den Dienst, das dauert einige Minuten. Am Ende steht „Fertig. Der Dienst läuft.“

Das Programm legt Passwort und Schlüssel selbst an und speichert sie in `deploy/.env`. Es zeigt sie nicht an. Das Passwort für die Anmeldung zeigen Sie so an:

```bash
grep EDITOR_PASSWORD deploy/.env
```

Legen Sie Passwort und die Zeile `SECRET_KEY` in Ihren Passwortmanager. Ohne `SECRET_KEY` sind gespeicherte KI-Schlüssel und Zugangsdaten nicht mehr lesbar.

## Verwaltung öffnen

**Bei `internet`:** die Adresse öffnen, die das Programm am Ende nennt, und mit dem Passwort anmelden.

**Bei `tunnel`:** Auf Ihrem Rechner (nicht auf dem Server) eine Verbindung aufbauen und offen lassen:

```bash
ssh -L 3511:127.0.0.1:3511 benutzer@adresse-des-servers
```

Dann im Browser <http://localhost:3511> öffnen und anmelden.

## Prüfen

- `https://rundgang.ihre-firma.de/health` zeigt `{"status":"ok"}`. Beim ersten Aufruf braucht der Webserver einen Moment für das Zertifikat.
- In der Verwaltung zeigt **„Teilen und exportieren“ → „Auf Webserver hochladen“**: „Der Webserver dieser Installation liefert Ihren Rundgang aus“. Das heißt, die Installation hat den Webserver erkannt. Nach dem Veröffentlichen steht der Link im Reiter **„Link und Einbetten“**.

## Weg 2: ohne mitinstallierten Webserver

Antworten Sie bei der Frage nach dem Webserver mit `n`. Das Programm fragt dann nach den beiden Adressen, die Ihr Proxy ausliefert, und startet den Dienst ohne Webserver. Den Proxy richten Sie nach [Betrieb hinter Nginx Proxy Manager](09-betrieb-proxy.md) ein.

## Wenn etwas nicht klappt

| Das passiert | Das ist meist der Grund | Das hilft |
|---|---|---|
| „Docker ist nicht installiert“ | Docker fehlt | Anleitung des Herstellers, Link oben |
| „Docker antwortet nicht“ | Dienst nicht gestartet, oder Ihr Benutzer darf Docker nicht benutzen | `sudo systemctl start docker`, danach `sudo usermod -aG docker $USER` und neu anmelden |
| „… ist keine gültige Adresse“ | `https://`, ein Pfad oder ein Tippfehler in der Adresse | Nur den Namen eingeben, z. B. `rundgang.ihre-firma.de` |
| „deploy/.env gibt es schon“ | Eine frühere Installation | Das Programm überschreibt nie von selbst. Wirklich neu anfangen: Datei vorher sichern und löschen |
| Browser warnt vor dem Zertifikat | Die Adresse zeigt noch nicht auf den Server, oder Port 80 und 443 sind zu | A-Eintrag und Firewall prüfen, ein paar Minuten warten. Meldungen: `docker compose -f deploy/compose.proxy.yaml -f deploy/compose.caddy.yaml -p theoria logs caddy` |
| Verwaltung meldet „Kein Zugriff“ | Ihre Adresse steht nicht in der Zugriffsliste | Datei `deploy/Caddyfile` öffnen, Adresse bei `remote_ip` ergänzen, dann `docker compose -f deploy/compose.proxy.yaml -f deploy/compose.caddy.yaml -p theoria restart caddy` |

## Von einer Installation vor Version 0.4.0 (einmalig)

Bis 0.3 hieß das Projekt `heliosrundgaenge`, jetzt `theoria`. Damit ändert sich auch der Name des Datenvolumes. So kommen Ihre Daten mit, spätere Updates brauchen das nicht mehr:

```bash
docker compose -f deploy/compose.proxy.yaml -p heliosrundgaenge down
git pull
bash deploy/daten-uebernehmen.sh
docker compose -f deploy/compose.proxy.yaml --env-file deploy/.env -p theoria up -d --build
```

Bei mitinstalliertem Webserver in beiden `docker compose`-Befehlen zusätzlich `-f deploy/compose.caddy.yaml` angeben. Der Webserver holt dann ein neues Zertifikat. **`down` ohne `-v`**: Mit `-v` würden die Daten gelöscht. `deploy/.env` bleibt unverändert, `SECRET_KEY` darf sich nicht ändern. Das alte Volume bleibt als Rückfallkopie erhalten, bis Sie es selbst entfernen.

## Updates und Sicherung

```bash
git pull
docker compose -f deploy/compose.proxy.yaml -f deploy/compose.caddy.yaml --env-file deploy/.env -p theoria up -d --build
```

Ohne mitinstallierten Webserver lassen Sie `-f deploy/compose.caddy.yaml` weg. Sichern Sie regelmäßig `deploy/.env` und das Volume des Dienstes. Der Befehl dafür steht in [Betrieb hinter Nginx Proxy Manager](09-betrieb-proxy.md#sicherung). Die Zertifikate liegen im Volume `caddy_data`. Sie müssen nicht gesichert werden, gehen sie verloren, holt Caddy neue.
