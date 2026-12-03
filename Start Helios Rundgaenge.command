#!/bin/bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
SERVICE_DIR=$(cd "$(dirname "$0")" && pwd)
export RUNDGANG_WORKSPACE="${RUNDGANG_WORKSPACE:-$HOME/_Workspace/3D Rundgang und Webserver mit KI erstellen und verteilen}"
export RUNDGANG_DATA_DIR="$RUNDGANG_WORKSPACE/data"
export RUNDGANG_UID=$(id -u)
export RUNDGANG_GID=$(id -g)
cd "$SERVICE_DIR"
mkdir -p "$RUNDGANG_DATA_DIR" "$RUNDGANG_WORKSPACE/.local-docker"
printf '{"cliPluginsExtraDirs":["/opt/homebrew/lib/docker/cli-plugins","/usr/local/lib/docker/cli-plugins"]}' > "$RUNDGANG_WORKSPACE/.local-docker/config.json"
DOCKER_ENDPOINT=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
if [ ! -f "$RUNDGANG_WORKSPACE/.env" ]; then
  node --input-type=module -e 'import {randomBytes} from "node:crypto";import {writeFileSync} from "node:fs";writeFileSync(process.argv[1],"EDITOR_PASSWORD="+randomBytes(24).toString("hex")+"\n",{mode:0o600});' "$RUNDGANG_WORKSPACE/.env"
fi
# SECRET_KEY (Verschlüsselung der KI-Schlüssel) ergänzen, falls er fehlt – nur anhängen, nie ausgeben.
if ! grep -q '^SECRET_KEY=.' "$RUNDGANG_WORKSPACE/.env"; then
  node --input-type=module -e 'import {randomBytes} from "node:crypto";import {readFileSync,appendFileSync} from "node:fs";const f=process.argv[1];const s=readFileSync(f);const nl=s.length&&s[s.length-1]!==10?"\n":"";appendFileSync(f,nl+"SECRET_KEY="+randomBytes(32).toString("base64")+"\n",{mode:0o600});' "$RUNDGANG_WORKSPACE/.env"
fi
docker --config "$RUNDGANG_WORKSPACE/.local-docker" --host "$DOCKER_ENDPOINT" compose --env-file "$RUNDGANG_WORKSPACE/.env" -f compose.yaml -f compose.preview.yaml -f compose.workspace.yaml up -d --build
for attempt in {1..60}; do
  if curl --silent --fail http://127.0.0.1:3500/health >/dev/null; then
    open http://localhost:3500/
    echo 'Helios Rundgänge läuft auf http://localhost:3500/'
    exit 0
  fi
  sleep 1
done
echo 'Der Dienst antwortet noch nicht. Bitte Docker-Status prüfen.'
exit 1
