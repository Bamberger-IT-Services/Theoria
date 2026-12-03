#!/bin/bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
SERVICE_DIR=$(cd "$(dirname "$0")" && pwd)
export RUNDGANG_WORKSPACE="${RUNDGANG_WORKSPACE:-$HOME/_Workspace/3D Rundgang und Webserver mit KI erstellen und verteilen}"
export RUNDGANG_DATA_DIR="$RUNDGANG_WORKSPACE/data"
export RUNDGANG_UID=$(id -u)
export RUNDGANG_GID=$(id -g)
cd "$SERVICE_DIR"
DOCKER_ENDPOINT=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
docker --config "$RUNDGANG_WORKSPACE/.local-docker" --host "$DOCKER_ENDPOINT" compose --env-file "$RUNDGANG_WORKSPACE/.env" -f compose.yaml -f compose.preview.yaml -f compose.workspace.yaml stop
echo 'Helios Rundgänge ist gestoppt. Alle gespeicherten Rundgänge bleiben erhalten.'
