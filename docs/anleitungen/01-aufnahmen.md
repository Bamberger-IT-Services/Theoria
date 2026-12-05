---
titel: Aufnahmen vorbereiten
app-hilfe-id: aufnahmen
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Aufnahmen vorbereiten

Wofür: Damit aus Ihren Fotos ein guter Rundgang wird – mit möglichst wenig Nacharbeit im Editor.

## Das brauchen Sie

- Eine Kamera oder App, die **360°-Kugelpanoramen im Format 2 : 1** (equirektangulär) als JPEG, PNG oder WebP liefert
- Ein Stativ
- Je Geschoss einen Grundriss als Bild (JPEG, PNG oder WebP)

Die Anwendung arbeitet mit Panoramafotos und klickbaren Übergängen, nicht mit 3D-Modellen. Tiefendaten von Scannern werden nicht verwendet.

## Geeignete Kameras

| Klasse | Beispiele | Eignung | Hinweise |
|---|---|---|---|
| 360°-Kamera, Verbrauchergeräte | z. B. Ricoh Theta, Insta360 X-Reihe, Kandao Qoocam | Empfohlen | Ein Auslösen, Bild fertig per App. Als „360°-Foto“ (equirektangulär, JPEG) exportieren, nicht das Rohformat. HDR-Modus und Fernauslöser verwenden. |
| Spiegelreflex oder Systemkamera mit Panoramakopf | Fisheye- oder Weitwinkelobjektiv, Nodalpunktkopf, Stitching mit PTGui oder Hugin | Sehr gut | Beste Qualität, aber Aufwand und Erfahrung nötig. |
| Smartphone mit Panorama-App | Apps, die Kugelpanoramen aus vielen Einzelfotos zusammensetzen | Eingeschränkt | Häufig Versatz an Kanten; für Tests. Normale Breitbild-Panoramen sind nicht geeignet. |
| LiDAR-/3D-Scanner | z. B. Matterport Pro, Leica BLK | Möglich | Nur die 360°-Fotos sind nutzbar. Export der Einzelpanoramen hängt vom Anbieter und Abo ab – vorher prüfen. |
| Drohne | Drohnen mit 360°-Panoramafunktion | Ergänzend | Für Außenansicht und Lage, als eigener Standort „Außen“. |

Gerätenamen sind Beispiele, keine Kaufempfehlung. Entscheidend sind die Anforderungen unten.

## Anforderungen an die Dateien

- Seitenverhältnis 2 : 1, fertig zusammengesetzt (nicht `.insp`, `.dng` oder Doppel-Fisheye)
- Mindestens 1024 × 512 px, **empfohlen 6000 × 3000 px** oder mehr
- Horizont gerade

Die Anwendung prüft das beim Hochladen und lehnt ungeeignete Dateien mit Grund ab.

![Upload mit Ergebnis je Datei](../bilder/screens/03-upload-abgelehnt.jpg)
*Upload mit Ergebnis je Datei*

## So nehmen Sie auf

1. **Stativ auf 1,4–1,6 m**, an allen Standorten gleich hoch.
2. **Immer gleich ausrichten:** Kameravorderseite an jedem Standort zur selben Wand, z. B. zur Straßenseite. Dann reicht später eine Kalibrierung je Geschoss.
3. **Ein Standort je Raum**, in großen Räumen alle 2–4 m einer. Vom einen Standort sollte der nächste zu sehen sein.
4. **Licht an, Türen offen**, HDR-Modus der Kamera verwenden.
5. **Raum verlassen** und per App auslösen.
6. In der Kamera-App als **360°-Foto (equirektangulär, JPEG)** exportieren.
7. Dateien in **Aufnahmereihenfolge** benennen – die Standortnummern folgen dem Upload.

## Vor dem Veröffentlichen prüfen

- Personen, Kennzeichen, Post, private Fotos im Bild?
- Stativ am Boden sichtbar? Retuschieren oder Bodenlogo verwenden.

## Häufige Probleme

| Problem | Ursache | Lösung |
|---|---|---|
| „Seitenverhältnis 4:3 – vermutlich kein 360°-Panorama“ | Normales Foto, Panorama oder Rohdatei | In der Kamera-App als 360°-Foto exportieren |
| Horizont schief | Kamera nicht waagerecht | Wasserwaage am Stativ, in der App „Horizont ausrichten“ |
| Unscharfe Kanten | Smartphone-Panorama, Bewegung | 360°-Kamera verwenden |
