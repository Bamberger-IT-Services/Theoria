#!/usr/bin/env bash
# Kopiert die Daten (Rundgänge, Bilder, Einstellungen) von einem alten Docker-Volume in das neue.
# Einmalig nach der Umbenennung auf Theoria. Das alte Volume wird nur gelesen und nie gelöscht.
#
#   bash deploy/daten-uebernehmen.sh [altes-volume] [neues-volume]
#   Vorgabe: heliosrundgaenge_rundgaenge  ->  theoria_rundgaenge
#
# Vorher den alten und den neuen Dienst stoppen. SECRET_KEY und EDITOR_PASSWORD müssen gleich bleiben,
# sonst sind gespeicherte KI-Schlüssel und Zugangsdaten nicht mehr lesbar.
set -euo pipefail

ALT=${1:-heliosrundgaenge_rundgaenge}
NEU=${2:-theoria_rundgaenge}
fehler() { echo "Fehler: $*" >&2; exit 1; }
NAME='^[A-Za-z0-9][A-Za-z0-9_.-]*$'
[[ "$ALT" =~ $NAME && "$NEU" =~ $NAME ]] || fehler "Ein Volume-Name enthält ungültige Zeichen."
[ "$ALT" != "$NEU" ] || fehler "Altes und neues Volume müssen verschieden sein."
command -v docker >/dev/null 2>&1 || fehler "Docker ist nicht installiert."
docker volume inspect "$ALT" >/dev/null 2>&1 || fehler "Das alte Volume „$ALT“ gibt es nicht. Vorhandene Volumes: docker volume ls"
for v in "$ALT" "$NEU"; do
  laeuft=$(docker ps -q --filter "volume=$v")
  [ -z "$laeuft" ] || fehler "Ein laufender Container nutzt „$v“. Erst stoppen (docker compose stop), dann erneut starten."
done
docker volume inspect "$NEU" >/dev/null 2>&1 || docker volume create "$NEU" >/dev/null
# Nie über vorhandene Daten kopieren.
inhalt=$(docker run --rm -v "$NEU":/neu:ro alpine sh -c 'ls -A /neu | head -n 1')
[ -z "$inhalt" ] || fehler "Das neue Volume „$NEU“ ist nicht leer. Nichts wurde geändert."
docker run --rm -v "$ALT":/alt:ro -v "$NEU":/neu alpine sh -c 'cp -a /alt/. /neu/'
alt_zahl=$(docker run --rm -v "$ALT":/alt:ro alpine sh -c 'find /alt -type f | wc -l' | tr -d ' ')
neu_zahl=$(docker run --rm -v "$NEU":/neu:ro alpine sh -c 'find /neu -type f | wc -l' | tr -d ' ')
[ "$alt_zahl" = "$neu_zahl" ] || fehler "Anzahl der Dateien weicht ab (alt $alt_zahl, neu $neu_zahl). Das alte Volume ist unverändert."
echo "Fertig: $neu_zahl Dateien von „$ALT“ nach „$NEU“ kopiert. Das alte Volume bleibt erhalten."
