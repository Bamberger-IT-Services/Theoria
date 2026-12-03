---
titel: Teilen und auf einer Website einbetten
app-hilfe-id: teilen-einbetten
gilt-ab-version: 1.4.0
zuletzt-geprüft: 2026-11-06
---

# Teilen und auf einer Website einbetten

> **Stand der Bilder:** Abbildungen aus dem Designprototyp, Beispielwerte erfunden.

Wofür: Den veröffentlichten Rundgang per Link, QR-Code oder eingebettet weitergeben.

## Schritte

1. Menü **„…“ → „Teilen und exportieren“**, Reiter **„Link und Einbetten“**.
2. **Link kopieren** für E-Mail oder Portal.
3. **Einbettungscode** mit **„Code kopieren“** übernehmen. Größe wählen:
   - **Automatisch** (empfohlen): passt sich der Seitenbreite an, 16 : 9, mindestens 320 px, höchstens 85 % der Fensterhöhe
   - **Fensterhöhe**: für eine eigene Rundgangseite
   - **Fest 600 px**: nur wenn das Layout es verlangt
4. **„Auf Smartphones erst nach Tippen starten“** eingeschaltet lassen – sonst dreht jedes Wischen das Panorama, statt die Seite zu scrollen.
5. **QR-Code** für Exposé oder Aushang als **SVG** oder **PNG** herunterladen.

Link, Einbettungscode und QR-Code führen zur öffentlichen Adresse des Dienstes (`PUBLIC_ORIGIN`), nicht zur Verwaltung. Vor dem ersten Veröffentlichen gibt es sie noch nicht, der Dialog sagt das.

![Link und Einbettungscode](../bilder/screens/12-teilen-link.jpg)

## WordPress

Block **„Individuelles HTML“** einfügen und den Einbettungscode hineinkopieren.

## Voraussetzung

Die Domain deiner Website muss als erlaubte Einbettungs-Domain eingetragen sein, sonst bleibt der Rahmen leer. Das schützt davor, dass fremde Seiten deine Rundgänge einbinden.

Im Reiter **„Link und Einbetten“** unter **„Erlaubte Einbettungs-Domains“** eine Adresse je Zeile eintragen, zum Beispiel `https://www.ihre-domain.de`, ohne Pfad, und **„Domains speichern“**. Das gilt sofort und für alle Rundgänge, nur auf der öffentlichen Adresse. Der Administrator kann zusätzlich feste Domains in `EMBED_ORIGINS` (`deploy/.env`) setzen; sie stehen dann unter der Liste.

## Auf dem Smartphone

Mit **„Auf Smartphones erst nach Tippen starten“** enthält der Code `?embed=1`. Auf Touch-Geräten unter 760 px Breite zeigt der Rahmen dann ein Vorschaubild mit **„Rundgang starten“**. Der Start öffnet den Rundgang im Vollbild. Gibt es kein Vollbild (iPhone), öffnet er einen neuen Tab.

## Ergebnis prüfen

Seite mit dem Rahmen aufrufen: Der Rundgang erscheint. Bleibt der Rahmen leer, meldet die Browser-Konsole `frame-ancestors`: Dann fehlt die Domain in der Liste.
