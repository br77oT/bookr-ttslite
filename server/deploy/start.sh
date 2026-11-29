#!/bin/bash
# Start script for TTSLite — (re)builds and starts the compose stack.
set -e
cd "$(dirname "$0")"
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
echo "Starting TTSLite..."
$DC down 2>/dev/null || true
docker rm -f ttslite_app >/dev/null 2>&1 || true   # stale container from an older project name
$DC up -d --build
echo "TTSLite started. Logs: $DC logs -f"
