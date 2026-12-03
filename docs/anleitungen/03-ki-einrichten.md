---
titel: KI einrichten
app-hilfe-id: ki-einrichten
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# KI einrichten

> **Stand der Bilder:** Abbildungen aus dem Designprototyp, Beispielwerte erfunden.

Wofür: Damit die Anwendung Raumnamen und Positionen vorschlagen kann. Nur für Administratoren.

## Das brauchst du

- Ein Konto bei OpenAI, Anthropic oder Google (Gemini) mit API-Schlüssel **oder** einen eigenen KI-Server (Ollama, LM Studio, vLLM, LocalAI)
- Bei Cloud-Anbietern: Klärung zum Datenschutz – es werden verkleinerte Panoramen und Grundrisse übertragen

## Schritte

1. **„KI-Einstellungen“** öffnen (Kopfzeile oder Menü „…“ im Editor).
2. **Anbieter** wählen.
3. **API-Schlüssel** einfügen und **„Schlüssel prüfen“**. Die Anwendung ruft die Modellliste deines Kontos ab.
4. **Modell** aus der Liste wählen. Die Liste kommt von deinem Konto. Nicht jede Liste sagt, ob ein Modell Bilder verarbeitet: Wähle ein Modell mit Bildeingabe. Fehlt dein Modell, nimm **„Andere Modellkennung eingeben …“**.
5. **Speichern.** Der Schlüssel wird verschlüsselt gespeichert und nie wieder angezeigt.

Jeder Schlüssel gehört zu seinem Anbieter. Wechselst du den Anbieter, bleibt er gespeichert, geht aber nicht an den neuen Anbieter. **„Schlüssel entfernen“** löscht ihn.

![KI-Einstellungen in drei Schritten](../bilder/screens/11-ki-einstellungen.jpg)

## Lokales Modell (ohne Cloud)

1. Anbieter **„Lokales Modell“** wählen.
2. **Server-Adresse** der OpenAI-kompatiblen Schnittstelle eintragen:
   - KI-Server als Container im selben Docker-Netzwerk: `http://ollama:11434/v1`
   - KI-Server direkt auf dem Rechner: `http://host.docker.internal:11434/v1`
   - **Nicht** `localhost` – das zeigt im Container auf den Container selbst.
3. **„Verbindung prüfen“**, Modell wählen, speichern. Die Prüfung ruft `{Adresse}/models` ab.

Erlaubt sind nur `http://` und `https://`, ohne Zugangsdaten und Parameter in der Adresse. Weiterleitungen folgt die Anwendung nicht: Trag die Zieladresse direkt ein. Verlangt der Server einen Schlüssel, trägst du ihn im Feld darunter ein. Über `http://` geht er unverschlüsselt durchs Netz, also nur im internen Netz verwenden.

Ein Schlüssel gehört zu genau dieser Adresse. Änderst du die Adresse, wird er nicht mitgeschickt; trag ihn neu ein. Speicherst du die neue Adresse ohne Schlüssel, ist der alte weg.

Beispiel für Ollama als zusätzlichen Dienst (ohne Internetzugang, nur intern erreichbar):

```yaml
services:
  ollama:
    image: ollama/ollama
    volumes: [ollama:/root/.ollama]
    networks: [intern]
networks:
  intern:
    internal: true
volumes:
  ollama:
```

Den Dienst `rundgaenge` zusätzlich in das Netzwerk `intern` aufnehmen. Modell installieren (vorübergehend mit Internetzugang): `docker compose exec ollama ollama pull qwen2.5vl:7b` (Beispiel). Für Bildmodelle sind meist 8–24 GB Grafikspeicher nötig.

## Häufige Probleme

| Meldung | Ursache | Lösung |
|---|---|---|
| Schlüssel abgelehnt (401) | Tippfehler, widerrufen | Neuen Schlüssel erzeugen |
| Limit oder fehlendes Guthaben | Konto ohne Zahlungsmittel, Limit erreicht | Beim Anbieter aufladen, Limits prüfen |
| Keine Berechtigung (403) | Schlüssel darf die Modellliste nicht lesen | Rechte prüfen oder „Andere Modellkennung eingeben …“ |
| Server nicht erreichbar | Falscher Port, anderes Netzwerk | Adresse wie oben, gemeinsames Docker-Netzwerk |
| „localhost“ zeigt auf den Container | localhost im Container | Dienstname oder `host.docker.internal` |
| Keine OpenAI-kompatible Schnittstelle (404) | Pfad fehlt | Adresse endet meist auf `/v1` |
| Server leitet weiter | Adresse zeigt auf eine Weiterleitung | Zieladresse direkt eintragen |
| Schlüssel nicht mitgeschickt | Adresse wurde geändert | Schlüssel für die neue Adresse eingeben |
