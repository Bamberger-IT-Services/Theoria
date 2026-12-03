---
titel: Standorte mit KI zuordnen
app-hilfe-id: ki-zuordnung
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Standorte mit KI zuordnen

> **Stand der Bilder:** Abbildungen aus dem Designprototyp, Beispielwerte erfunden.

Wofür: Vorschläge für Raumnamen und Positionen im Grundriss erhalten – als Schätzung, die du prüfst.

## Das brauchst du

- Eingerichtete KI ([KI einrichten](03-ki-einrichten.md))
- Hochgeladene Panoramen und mindestens einen Grundriss

## Schritte

1. **„Mit KI zuordnen“** öffnen. Die Liste zeigt genau, was übertragen wird und was nicht. Alle Grundrisse gehen in einem Lauf mit, jeder mit seinem Geschossnamen, dazu die angelegten Räume.
2. Zustimmung anhaken und **„Zuordnung vorschlagen“**. Die Auswertung lässt sich abbrechen; Abbrechen, Esc oder Schließen beenden auch die Anfrage an den Anbieter. Für einen neuen Lauf stimmst du erneut zu.
3. Jeden Vorschlag prüfen: **Übernehmen**, **Nur Name und Raum** oder **Ablehnen**. Raum, Geschoss, Begründung und Selbsteinschätzung (hoch, mittel, niedrig) stehen dabei. Mehrere auf einmal: anhaken und **„Ausgewählte übernehmen“**. Mit **„Im Grundriss prüfen“** gehst du die Vorschläge stattdessen im Editor durch: Die Karte steht im Inspektor neben Panorama und Grundriss.
4. Übernommene Positionen bleiben gestrichelt als **„KI-Schätzung“**, bis du sie bestätigst oder verschiebst.

![KI-Vorschläge prüfen](../bilder/screens/05-ki-pruefung.jpg)

## Räume und Geschosse

- Ein Raum mit dem Zusatz **„neu“** gibt es noch nicht. Er entsteht erst, wenn du den Vorschlag übernimmst, und steht dann unter „Räume verwalten“ als **„Aus KI-Vorschlag“**.
- **Nur Name und Raum** setzt Namen und Raum. Position und Geschoss bleiben, wie sie sind.
- Schlägt die KI ein anderes Geschoss vor, steht das beim Vorschlag. Der Standort zieht erst beim **Übernehmen** um. Eine eigene Kalibrierung des Standorts entfällt dann, weil sie zum alten Grundriss gehört; es gilt die des Zielgeschosses.

## Rückgängig

Jede Entscheidung lässt sich am Vorschlag mit **„Rückgängig“** zurücknehmen, auch die Übernahme über eine Position, die du selbst gesetzt hattest. Nach dem Schließen steht es kurz in der Meldung, für alle Übernahmen zusammen.

Löschst du während der Prüfung ein Geschoss, ist für seine Vorschläge nur noch **Nur Name und Raum** möglich. Ersetzt du einen Grundriss, weist der Vorschlag darauf hin, dass die Position abweichen kann.

## Wichtig

- Die KI misst nicht, sie schätzt. Nichts wird ohne dich übernommen oder veröffentlicht.
- Der Veröffentlichen-Dialog warnt vor unbestätigten KI-Schätzungen.
- Manuelle Korrektur ist jederzeit möglich.
