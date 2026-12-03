---
titel: Den ersten Rundgang erstellen
app-hilfe-id: erster-rundgang
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Den ersten Rundgang erstellen

> **Stand der Bilder:** Abbildungen aus der Anwendung mit Beispieldaten. Räume und Kalibrierung zeigen noch den Designprototyp.

Wofür: Vom leeren Projekt zum veröffentlichten Rundgang.

## Das brauchst du

- Die Panoramen (siehe [Aufnahmen vorbereiten](01-aufnahmen.md))
- Je Geschoss einen Grundriss
- Etwa 20–40 Minuten für eine Wohnung

## Schritte

### 1. Rundgang anlegen

In der Übersicht **„Rundgang anlegen“** wählen. Den Namen änderst du direkt im Titel oben im Editor oder im Menü **„…“** unter **„Objektangaben & Freigaben“**. Dort stehen auch Helios-IDs, Miete und Fläche, Adresse und die Freigaben.

![Rundgangübersicht](../bilder/screens/01-uebersicht.jpg)

### 2. Panoramen hochladen

Im leeren Rundgang ist die ganze große Fläche das Klickziel; später die Fläche **„360°-Bilder hochladen“** links. Klicken oder Dateien darauf ziehen. Für jedes Bild entsteht ein Aufnahmestandort. Die Liste zeigt je Datei „Wird geprüft“, „Übernommen“ oder „Abgelehnt“ mit Grund und oben die Zusammenfassung; **„Ausblenden“** räumt sie weg. **„Aufnahmetipps“** direkt darunter öffnet [Aufnahmen vorbereiten](01-aufnahmen.md) in der Hilfe.

Ein Panorama tauschst du im Inspektor mit **„Panorama ersetzen“** aus. **„Standort ohne Bild anlegen“** legt einen Standort an, dessen Bild du später nachreichst.

![Editor mit Aufnahmen und Panorama](../bilder/screens/02-editor.jpg)

### 3. Räume anlegen und zuordnen

Mehrere Aufnahmen können im selben Raum liegen. Im Inspektor unter **Raum** einen Raum wählen oder **„＋ Neuen Raum anlegen …“**. Über **„Räume verwalten“** (im Inspektor, unter der Liste und im Menü **„…“**) benennst du Räume um und trägst die Fläche ein. Die Fläche bleibt intern, Besucher sehen sie nicht.

Sobald es Räume gibt, gruppiert die Liste danach; Aufnahmen ohne Raum stehen oben unter **„Ohne Raum“**. Besucher sehen sie unter **„Weitere Ansichten“**. Gibt es keine Räume, bleibt die Liste flach, Standorte ohne Position stehen dann unter **„Nicht im Grundriss“**.

Löschen entfernt nur die Gruppe, die Standorte bleiben erhalten. Direkt danach holt **„Rückgängig“** im Dialog den Raum samt Zuordnung zurück.

![Räume verwalten](../bilder/screens/17-raeume.jpg)

### 4. Grundriss hochladen und Geschosse anlegen

Im Bereich **Grundriss** den Plan hochladen; **„Ersetzen“** tauscht ihn aus. Der erste Plan wird zum **Erdgeschoss**. Weitere Etagen legst du mit **„＋ Geschoss“** an, jede bekommt einen eigenen Reiter und Plan. Das Stift-Symbol öffnet Name und Kürzel; Besucher sehen das Kürzel im Umschalter.

**„Geschoss löschen“** entfernt Plan und Positionen dieses Geschosses, die Standorte stehen danach wieder unter „Nicht im Grundriss“. **„Rückgängig“** in der Meldung holt beides zurück. Das letzte Geschoss lässt sich nicht löschen.

### 5. Standorte im Grundriss platzieren

Standort in der Liste wählen, dann in den Grundriss klicken oder **„In die Mitte setzen“** wählen. Der Hinweis über dem Plan sagt, was gerade möglich ist. Punkte lassen sich ziehen oder fokussiert mit den Pfeiltasten verschieben: 0,5 % je Druck, mit Umschalt 2 %. Jede Änderung zeigt unten **„Rückgängig“**; schnell aufeinanderfolgende Schritte nimmt es gemeinsam zurück.

Ein Grundriss zeigt nur die Punkte seines Geschosses. Wählst du einen Standort, springt der Reiter in sein Geschoss. Klickst du im Plan eines anderen Geschosses, zieht der Standort dorthin um; der Hinweis über dem Plan sagt das vorher.

Gestrichelte Punkte sind KI-Schätzungen. Prüfe sie im Panorama und wähle **„Position bestätigen“** oder verschiebe den Punkt. Die Herkunft steht im Inspektor unter **Position im Grundriss**.

### 6. Standorte verbinden

In der Werkzeugleiste **„Übergang setzen“**, dann ins Panorama an die Stelle klicken, wo es weitergeht (z. B. eine Tür). Mit der Tastatur drehst du das Panorama mit den Pfeiltasten, **Enter** setzt in die Bildmitte. **Esc** bricht ab. Das Ziel ist mit dem nächstgelegenen, noch nicht verbundenen Standort vorbelegt. Im Inspektor prüfst du Ziel und Beschriftung und schaltest **Rückweg** ein: Das legt im Ziel einen Übergang zurück an, in dessen Startblickrichtung. Ausschalten entfernt ihn wieder, und **„Rückgängig“** holt ihn zurück. Gibt es dort schon einen selbst gesetzten Übergang zurück, wird er nur verknüpft; Ausschalten löst dann die Verknüpfung und löscht nichts.

Den Hotspot ziehst du direkt im Panorama an die richtige Stelle; fokussiert gehen auch die Pfeiltasten, die Felder **Horizontal** und **Vertikal** sind für Feinarbeit. **„Info-Punkt“** setzt statt eines Übergangs einen Text. **„Hotspot entfernen“** löscht auch einen automatisch angelegten Rückweg und lässt sich rückgängig machen.

![Ausgewählter Übergang mit Inspektor](../bilder/screens/04-hotspot.jpg)

### 7. Startblick und Blickrichtung

**„Als Startblick“** speichert die aktuelle Ansicht; im Inspektor steht daneben, wohin du gerade schaust.

**„Ausrichtung kalibrieren“** verbindet Panorama und Grundriss, der Standort braucht dafür eine Position: markante Stelle unter das Fadenkreuz drehen, **„Diese Stelle verwenden“**, dann dieselbe Stelle im Grundriss anklicken. **Esc** bricht ab. Das Feld **„Versatz zum Grundriss“** im Inspektor zeigt das Ergebnis; dort justierst du fein, gibst den Wert mit der Tastatur ein oder entfernst ihn, indem du das Feld leerst. Sind alle Aufnahmen eines Geschosses gleich ausgerichtet, genügt eine Kalibrierung: Stift-Symbol am Geschoss, **„Von … übernehmen“**. Sie gilt für alle Standorte ohne eigene Kalibrierung. Erst danach zeigt der Grundriss die Blickrichtung.

![Kalibrierung, Schritt 1](../bilder/screens/07-kalibrierung.jpg)

### 8. Vorschau und veröffentlichen

**„Vorschau“** zeigt den Rundgang wie für Besucher. Der Kopf trennt zwei Dinge: links den Speicherstand (**„Gespeichert · 14:32“**), daneben den Veröffentlichungsstand (**„Entwurf · nicht öffentlich“**, **„Öffentlich · entspricht Entwurf“** oder **„Älterer Stand · 2 Änderungen“**; darauf klicken zeigt die Liste).

**„Veröffentlichen“** bzw. **„Änderungen veröffentlichen“** fragt nach und listet Änderungen und Warnungen (z. B. nicht platzierte Standorte). Standorte ohne Panorama verhindern das Veröffentlichen. **„Veröffentlichung zurücknehmen“** steht im Menü **„…“**; der Entwurf bleibt erhalten.

![Änderungen seit dem letzten Veröffentlichen](../bilder/screens/06-entwurf-geaendert.jpg)

## Ergebnis prüfen

- Status im Kopf: **„Öffentlich · entspricht Entwurf“**
- Anfragen von Besuchern stehen im Menü **„…“** unter **„Anfragen“**
- Link auf dem Smartphone öffnen: Grundriss eingeklappt, alle Übergänge erreichbar

![Besucheransicht Desktop](../bilder/screens/08-besucher-desktop.jpg)

![Besucheransicht Smartphone](../bilder/screens/09-besucher-smartphone.jpg)

## Papierkorb

Das Papierkorb-Symbol auf einer Karte fragt nach und verschiebt den Rundgang dann in den Papierkorb. Unten erscheint kurz die Meldung mit **„Rückgängig“** – damit ist er sofort zurück (als Entwurf; ein vorher veröffentlichter Rundgang muss erneut veröffentlicht werden).

Gelöschte Rundgänge liegen im Reiter **Papierkorb** und lassen sich als Entwurf wiederherstellen.

Die Karten in der Übersicht zeigen den Stand: **Entwurf**, **Veröffentlicht** und zusätzlich **Entwurf geändert**, wenn der Entwurf vom veröffentlichten Stand abweicht – dann im Editor erneut veröffentlichen.

![Papierkorb](../bilder/screens/10-papierkorb.jpg)

## Hilfe in der Anwendung

**„Hilfe“** oben rechts öffnet alle Anleitungen, im Editor steht sie auch im Menü **„…“**. Links wie **„Anleitung“** und **„Aufnahmetipps“** springen direkt zum passenden Abschnitt, auch aus einem offenen Dialog. Auf dem Desktop erscheint die Hilfe rechts, auf dem Smartphone als Fläche von unten. **Esc**, das **X** oder ein Klick daneben schließt sie, ein offener Dialog bleibt dabei stehen.

## Häufige Probleme

| Problem | Lösung |
|---|---|
| „Nicht gespeichert“ im Kopf | Verbindung prüfen, „Jetzt erneut versuchen“ |
| Standort im falschen Geschoss | Geschoss-Reiter wählen, in den Plan klicken – der Standort wird verschoben |
| Keine Blickrichtung im Grundriss | Kalibrierung fehlt (Schritt 7) |
