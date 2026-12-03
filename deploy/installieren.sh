#!/usr/bin/env bash
# Installationsprogramm für den Rundgang-Dienst auf einem eigenen Server (eigenständig, ohne Helios).
# Fragt, was gebraucht wird, legt deploy/.env und bei Bedarf deploy/Caddyfile an und startet den Dienst.
#
#   bash deploy/installieren.sh                  fragt alles
#   bash deploy/installieren.sh --nur-erzeugen   legt nur die Dateien an, startet nichts
#
# Ohne Rückfragen (Skript, Test): Antworten als Umgebungsvariablen, siehe Abschnitt „Antworten“.
# Geheimnisse werden erzeugt und nur in deploy/.env (Rechte 600) abgelegt, nie ausgegeben.
set -euo pipefail

HIER=$(cd "$(dirname "$0")" && pwd)
NUR_ERZEUGEN=0
[ "${1:-}" = "--nur-erzeugen" ] && NUR_ERZEUGEN=1
PROJEKT=${RUNDGANG_PROJEKT:-heliosrundgaenge}

# ── Antworten (vorbelegt, wenn als Umgebungsvariable gesetzt) ────────────────────────────
WEBSERVER=${RUNDGANG_WEBSERVER:-}      # ja = Webserver mit HTTPS mitinstallieren, nein = eigener Proxy
DOMAIN=${RUNDGANG_DOMAIN:-}            # Adresse der Rundgänge, z. B. rundgang.deine-firma.de
EMAIL=${RUNDGANG_EMAIL:-}              # für Hinweise der Zertifizierungsstelle, darf leer sein
VERWALTUNG=${RUNDGANG_VERWALTUNG:-}    # tunnel = nur per SSH-Tunnel, internet = eigene Adresse mit Anmeldung
ADMIN_DOMAIN=${RUNDGANG_ADMIN_DOMAIN:-}
ZULASSEN=${RUNDGANG_ZULASSEN:-}        # erlaubte Adressen für die Verwaltung, durch Leerzeichen getrennt
PUBLIC_URL=${RUNDGANG_PUBLIC_ORIGIN:-} # nur ohne Webserver: https://… der Rundgänge
ADMIN_URL=${RUNDGANG_ADMIN_ORIGIN:-}   # nur ohne Webserver: https://… der Verwaltung
INTERAKTIV=1
[ -n "$WEBSERVER" ] && INTERAKTIV=0

fehler() { echo "Fehler: $*" >&2; exit 1; }
frage() { # frage "Text" "Vorgabe" -> Antwort in $ANTWORT
  local eingabe
  if [ "$INTERAKTIV" = 1 ]; then
    read -r -p "$1 [${2}] " eingabe || eingabe=""
  else
    eingabe=""
  fi
  ANTWORT=${eingabe:-$2}
}
klein() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
zufall() { # zufall hex|base64 Bytes
  if command -v openssl >/dev/null 2>&1; then
    if [ "$1" = hex ]; then openssl rand -hex "$2"; else openssl rand -base64 "$2"; fi
  else
    # Ohne openssl: aus dem Zufallsgenerator des Systems
    if [ "$1" = hex ]; then head -c "$2" /dev/urandom | od -An -tx1 | tr -d ' \n'; else head -c "$2" /dev/urandom | base64 | tr -d '\n'; fi
  fi
}
NAME='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
gueltiger_name() { [[ "$1" =~ $NAME ]]; }
gueltige_adresse() { [[ "$1" =~ ^https://[a-z0-9.-]+(:[0-9]+)?$ ]]; }

echo "Rundgang-Dienst installieren"
echo

# ── Voraussetzungen ──────────────────────────────────────────────────────────────────────
if [ "$NUR_ERZEUGEN" = 0 ]; then
  command -v docker >/dev/null 2>&1 || fehler "Docker ist nicht installiert. Anleitung: https://docs.docker.com/engine/install/"
  docker compose version >/dev/null 2>&1 || fehler "Docker Compose fehlt. Anleitung: https://docs.docker.com/compose/install/"
  docker info >/dev/null 2>&1 || fehler "Docker antwortet nicht. Läuft der Dienst, und darf dieser Benutzer Docker verwenden (Gruppe „docker“)?"
fi
if [ -f "$HIER/.env" ]; then
  frage "Es gibt schon eine Konfiguration (deploy/.env). Überschreiben? Die bisherigen Passwörter gehen dann verloren (j/n)" n
  [ "$(klein "$ANTWORT")" = j ] || fehler "Abgebrochen, nichts wurde geändert."
  [ "$INTERAKTIV" = 0 ] && fehler "deploy/.env gibt es schon. Zum Überschreiben die Datei vorher löschen."
fi

# ── Webserver ────────────────────────────────────────────────────────────────────────────
echo "Die Rundgänge brauchen einen Webserver mit HTTPS, damit Besucher sie im Internet öffnen können."
echo "Das Programm kann ihn gleich mitinstallieren (Caddy, das Zertifikat holt er sich selbst)."
echo "Das geht nur, wenn die Ports 80 und 443 auf diesem Server frei sind und deine Adresse schon auf ihn zeigt."
echo
[ -z "$WEBSERVER" ] && { frage "Webserver mitinstallieren? (j/n)" j; WEBSERVER=$(klein "$ANTWORT"); }
case "$WEBSERVER" in j|ja|y|yes) WEBSERVER=ja ;; n|nein|no) WEBSERVER=nein ;; *) fehler "Bitte j oder n antworten." ;; esac

if [ "$WEBSERVER" = ja ]; then
  [ -z "$DOMAIN" ] && { frage "Adresse für die Rundgänge, z. B. rundgang.deine-firma.de" ""; DOMAIN=$ANTWORT; }
  DOMAIN=$(klein "$DOMAIN")
  gueltiger_name "$DOMAIN" || fehler "„$DOMAIN“ ist keine gültige Adresse. Beispiel: rundgang.deine-firma.de (ohne https:// und ohne Pfad)."
  [ "$INTERAKTIV" = 1 ] && [ -z "$EMAIL" ] && { frage "E-Mail-Adresse für Hinweise zum Zertifikat (darf leer bleiben)" ""; EMAIL=$ANTWORT; }
  if [ -n "$EMAIL" ] && ! [[ "$EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then fehler "„$EMAIL“ ist keine gültige E-Mail-Adresse."; fi
  echo
  echo "Die Verwaltung (Editor) ist der Teil, in dem du Rundgänge bearbeitest. Sie sollte nicht für jeden erreichbar sein."
  echo "  tunnel   Nur auf diesem Server, du öffnest sie bei Bedarf über einen SSH-Tunnel (am sichersten)."
  echo "  internet Über eine eigene Adresse mit Anmeldung. Besser mit Einschränkung auf deine Büro- oder VPN-Adresse."
  echo
  [ -z "$VERWALTUNG" ] && { frage "Verwaltung: tunnel oder internet?" tunnel; VERWALTUNG=$(klein "$ANTWORT"); }
  case "$VERWALTUNG" in tunnel|internet) ;; *) fehler "Bitte „tunnel“ oder „internet“ angeben." ;; esac
  if [ "$VERWALTUNG" = internet ]; then
    [ -z "$ADMIN_DOMAIN" ] && { frage "Adresse für die Verwaltung" "verwaltung.$DOMAIN"; ADMIN_DOMAIN=$ANTWORT; }
    ADMIN_DOMAIN=$(klein "$ADMIN_DOMAIN")
    gueltiger_name "$ADMIN_DOMAIN" || fehler "„$ADMIN_DOMAIN“ ist keine gültige Adresse."
    [ "$ADMIN_DOMAIN" = "$DOMAIN" ] && fehler "Verwaltung und Rundgänge brauchen verschiedene Adressen."
    [ "$INTERAKTIV" = 1 ] && [ -z "$ZULASSEN" ] && { frage "Nur diese Adressen zulassen, z. B. 203.0.113.7 oder 10.8.0.0/24 (leer = jeder, nur mit Anmeldung)" ""; ZULASSEN=$ANTWORT; }
    for a in $ZULASSEN; do [[ "$a" =~ ^[0-9a-fA-F:.]+(/[0-9]{1,3})?$ ]] || fehler "„$a“ ist keine Adresse oder kein Netz."; done
    PUBLIC_URL="https://$DOMAIN"; ADMIN_URL="https://$ADMIN_DOMAIN"
  else
    PUBLIC_URL="https://$DOMAIN"; ADMIN_URL="http://localhost:3511"
  fi
else
  [ -z "$PUBLIC_URL" ] && { frage "Adresse der Rundgänge mit https://, z. B. https://rundgang.deine-firma.de" ""; PUBLIC_URL=$ANTWORT; }
  [ -z "$ADMIN_URL" ] && { frage "Adresse der Verwaltung mit https://, z. B. https://verwaltung.deine-firma.de" ""; ADMIN_URL=$ANTWORT; }
  PUBLIC_URL=$(klein "$PUBLIC_URL"); ADMIN_URL=$(klein "$ADMIN_URL")
  gueltige_adresse "$PUBLIC_URL" || fehler "„$PUBLIC_URL“ ist keine gültige Adresse. Beispiel: https://rundgang.deine-firma.de (ohne Pfad und ohne / am Ende)."
  gueltige_adresse "$ADMIN_URL" || fehler "„$ADMIN_URL“ ist keine gültige Adresse. Beispiel: https://verwaltung.deine-firma.de"
fi

# ── Dateien anlegen ──────────────────────────────────────────────────────────────────────
umask 077
{
  echo "# Von installieren.sh angelegt. Enthält Geheimnisse: nie weitergeben, nie ins Repository."
  echo "EDITOR_PASSWORD=$(zufall hex 24)"
  echo "SECRET_KEY=$(zufall base64 32)"
  echo "TRUSTED_PROXIES="
  echo "PUBLIC_ORIGIN=$PUBLIC_URL"
  echo "ADMIN_ORIGIN=$ADMIN_URL"
  echo "EMBED_ORIGINS="
  echo "HELIOS_ORIGIN="
  echo "DOCS_URL="
  echo "ALLOW_BASIC_AUTH=0"
} > "$HIER/.env"
chmod 600 "$HIER/.env"

DATEIEN=(-f "$HIER/compose.proxy.yaml")
if [ "$WEBSERVER" = ja ]; then
  {
    echo "# Von installieren.sh angelegt. Caddy holt und erneuert die Zertifikate selbst."
    if [ -n "$EMAIL" ]; then echo "{"; echo "	email $EMAIL"; echo "}"; fi
    echo
    echo "$DOMAIN {"
    echo "	header Strict-Transport-Security \"max-age=31536000\""
    echo "	request_body {"
    echo "		max_size 1MB"
    echo "	}"
    echo "	reverse_proxy rundgaenge:3010"
    echo "}"
    if [ "$VERWALTUNG" = internet ]; then
      echo
      echo "$ADMIN_DOMAIN {"
      if [ -n "$ZULASSEN" ]; then
        echo "	@fremd not remote_ip $ZULASSEN"
        echo "	respond @fremd \"Kein Zugriff\" 403"
      fi
      echo "	header Strict-Transport-Security \"max-age=31536000\""
      echo "	request_body {"
      echo "		max_size 64MB"
      echo "	}"
      echo "	reverse_proxy rundgaenge:3011"
      echo "}"
    fi
  } > "$HIER/Caddyfile"
  chmod 644 "$HIER/Caddyfile" # enthält keine Geheimnisse; Caddy läuft ohne Sonderrechte und muss sie lesen können
  DATEIEN+=(-f "$HIER/compose.caddy.yaml")
fi

echo
echo "Konfiguration angelegt: deploy/.env$([ "$WEBSERVER" = ja ] && echo " und deploy/Caddyfile")."
if [ "$NUR_ERZEUGEN" = 1 ]; then
  echo "Nur erzeugt, nicht gestartet. Start: docker compose ${DATEIEN[*]} --env-file $HIER/.env -p $PROJEKT up -d --build"
  exit 0
fi

# ── Starten ──────────────────────────────────────────────────────────────────────────────
docker network inspect proxy >/dev/null 2>&1 || docker network create proxy >/dev/null
echo "Dienst wird gebaut und gestartet. Das dauert beim ersten Mal einige Minuten …"
docker compose "${DATEIEN[@]}" --env-file "$HIER/.env" -p "$PROJEKT" up -d --build

echo "Warte, bis der Dienst bereit ist …"
BEREIT=0
for _ in $(seq 1 60); do
  ZUSTAND=$(docker inspect --format '{{.State.Health.Status}}' "${PROJEKT}-rundgaenge-1" 2>/dev/null || true)
  [ "$ZUSTAND" = healthy ] && { BEREIT=1; break; }
  sleep 2
done
[ "$BEREIT" = 1 ] || fehler "Der Dienst ist nicht gestartet. Meldungen: docker compose ${DATEIEN[*]} -p $PROJEKT logs rundgaenge"

echo
echo "Fertig. Der Dienst läuft."
if [ "$WEBSERVER" = ja ]; then
  echo "Rundgänge: https://$DOMAIN/r/… (das Zertifikat holt Caddy beim ersten Aufruf, das dauert einen Moment)"
  echo "  Voraussetzung: $DOMAIN zeigt schon auf diesen Server, und die Ports 80 und 443 sind von außen offen."
fi
if [ "$WEBSERVER" = ja ] && [ "$VERWALTUNG" = internet ]; then
  echo "Verwaltung: https://$ADMIN_DOMAIN"
else
  echo "Verwaltung per SSH-Tunnel: auf deinem Rechner  ssh -L 3511:127.0.0.1:3511 BENUTZER@ADRESSE-DIESES-SERVERS"
  echo "  dann im Browser http://localhost:3511 öffnen."
fi
echo "Passwort der Verwaltung anzeigen:  grep EDITOR_PASSWORD $HIER/.env"
echo "Beides, .env und das Volume des Dienstes, gehört in die Datensicherung. Anleitung: docs/anleitungen/13-installation-eigenstaendig.md"
