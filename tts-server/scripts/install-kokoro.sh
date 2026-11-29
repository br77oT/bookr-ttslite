#!/bin/bash

# Kokoro TTS Installation Script
#
# Starts the Kokoro-FastAPI sidecar (an OpenAI-compatible TTS server) in Docker.
# The TTSLite TTS server proxies to it when the Kokoro engine is enabled.
#
# Usage:
#   ./install-kokoro.sh              # auto-detect GPU/CPU, pull, run, wait for health
#   ./install-kokoro.sh --cpu        # force the CPU image
#   ./install-kokoro.sh --gpu        # force the GPU image
#   ./install-kokoro.sh --port 8881  # use a different host port
#   ./install-kokoro.sh --recreate   # replace an existing container
#   ./install-kokoro.sh --status     # show container + health status and exit
#   ./install-kokoro.sh --stop       # stop and remove the container and exit
#   ./install-kokoro.sh --help

set -euo pipefail

# ---------- defaults ----------
PORT="${KOKORO_PORT:-8880}"
NAME="${KOKORO_CONTAINER:-kokoro-tts}"
IMAGE_GPU="ghcr.io/remsky/kokoro-fastapi-gpu:latest"
IMAGE_CPU="ghcr.io/remsky/kokoro-fastapi-cpu:latest"
IMAGE=""              # resolved below
MODE="auto"           # auto | gpu | cpu
RECREATE=0
WAIT_TIMEOUT="${KOKORO_WAIT_TIMEOUT:-300}"
ACTION="install"      # install | status | stop

# ---------- helpers ----------
info()  { echo "[INFO] $*"; }
ok()    { echo "[OK] $*"; }
warn()  { echo "[WARN] $*" >&2; }
err()   { echo "[ERROR] $*" >&2; }

usage() {
    sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
}

voices_url() { echo "http://localhost:${PORT}/v1/audio/voices"; }

container_exists() { docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; }
container_running() { docker ps --format '{{.Names}}' | grep -qx "$NAME"; }

health_ok() { curl -fsS --max-time 5 "$(voices_url)" >/dev/null 2>&1; }

detect_mode() {
    if [ "$MODE" != "auto" ]; then return; fi
    if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
        MODE="gpu"
    else
        MODE="cpu"
    fi
}

# ---------- arg parsing ----------
while [ $# -gt 0 ]; do
    case "$1" in
        --cpu) MODE="cpu" ;;
        --gpu) MODE="gpu" ;;
        --port) PORT="$2"; shift ;;
        --name) NAME="$2"; shift ;;
        --image) IMAGE="$2"; shift ;;
        --recreate) RECREATE=1 ;;
        --timeout) WAIT_TIMEOUT="$2"; shift ;;
        --status) ACTION="status" ;;
        --stop) ACTION="stop" ;;
        -h|--help) usage ;;
        *) err "Unknown option: $1"; echo "Try --help"; exit 1 ;;
    esac
    shift
done

echo "========================================"
echo "Kokoro TTS (Kokoro-FastAPI) — Docker sidecar"
echo "========================================"
echo ""

# ---------- prerequisite: docker ----------
if ! command -v docker >/dev/null 2>&1; then
    err "Docker is not installed. Install Docker first: https://docs.docker.com/engine/install/"
    exit 1
fi
if ! docker info >/dev/null 2>&1; then
    err "Docker daemon is not reachable. Is it running, and do you have permission (docker group)?"
    exit 1
fi

# ---------- status / stop subcommands ----------
if [ "$ACTION" = "status" ]; then
    if container_running; then
        ok "Container '$NAME' is running."
        docker ps --filter "name=^${NAME}$" --format '  {{.Image}}  {{.Status}}  {{.Ports}}'
        if health_ok; then
            ok "Sidecar is healthy at $(voices_url)"
            count=$(curl -fsS "$(voices_url)" | grep -o '"' | wc -l)
            info "Voices endpoint responded (approx payload size ${count} quote-chars)."
        else
            warn "Container running but health check failed (may still be loading the model)."
        fi
    elif container_exists; then
        warn "Container '$NAME' exists but is not running."
        docker ps -a --filter "name=^${NAME}$" --format '  {{.Image}}  {{.Status}}'
    else
        info "No container named '$NAME'."
    fi
    exit 0
fi

if [ "$ACTION" = "stop" ]; then
    if container_exists; then
        info "Stopping and removing '$NAME'..."
        docker rm -f "$NAME" >/dev/null
        ok "Removed."
    else
        info "No container named '$NAME' to stop."
    fi
    exit 0
fi

# ---------- install ----------
detect_mode
if [ -z "$IMAGE" ]; then
    if [ "$MODE" = "gpu" ]; then IMAGE="$IMAGE_GPU"; else IMAGE="$IMAGE_CPU"; fi
fi
info "Mode:      $MODE"
info "Image:     $IMAGE"
info "Port:      $PORT"
info "Container: $NAME"
echo ""

# GPU sanity check
GPU_ARGS=()
if [ "$MODE" = "gpu" ]; then
    if ! command -v nvidia-smi >/dev/null 2>&1; then
        warn "No nvidia-smi found; GPU mode may fail. Consider --cpu."
    fi
    GPU_ARGS=(--gpus all)
fi

# Already running?
if container_running; then
    if [ "$RECREATE" = "1" ]; then
        info "Recreating existing container..."
        docker rm -f "$NAME" >/dev/null
    else
        ok "Container '$NAME' is already running. Use --recreate to replace it."
        if health_ok; then
            ok "Already healthy at $(voices_url)"
            exit 0
        fi
        info "Waiting for it to become healthy..."
    fi
elif container_exists; then
    info "Removing stale (stopped) container '$NAME'..."
    docker rm -f "$NAME" >/dev/null
fi

# Port availability (best-effort; skip if it's our own container)
if ! container_running; then
    if command -v ss >/dev/null 2>&1 && ss -ltn "( sport = :$PORT )" 2>/dev/null | grep -q ":$PORT"; then
        err "Port $PORT is already in use by another process. Choose another with --port."
        exit 1
    fi
fi

# Start the container (unless we're just waiting on an already-running one)
if ! container_running; then
    info "Pulling image (first run may download several GB)..."
    docker pull "$IMAGE"

    info "Starting container..."
    docker run -d \
        --name "$NAME" \
        --restart unless-stopped \
        "${GPU_ARGS[@]}" \
        -p "${PORT}:8880" \
        "$IMAGE" >/dev/null
    ok "Container started."
fi

# ---------- wait for health ----------
echo ""
info "Waiting up to ${WAIT_TIMEOUT}s for Kokoro to load its model and become ready..."
elapsed=0
while [ "$elapsed" -lt "$WAIT_TIMEOUT" ]; do
    if health_ok; then
        echo ""
        ok "Kokoro is ready at $(voices_url)"
        break
    fi
    # Bail early if the container died
    if ! container_running; then
        echo ""
        err "Container '$NAME' exited unexpectedly. Recent logs:"
        docker logs --tail 30 "$NAME" 2>&1 | sed 's/^/    /' || true
        exit 1
    fi
    printf '.'
    sleep 3
    elapsed=$((elapsed + 3))
done

if ! health_ok; then
    echo ""
    err "Timed out waiting for Kokoro to become healthy. Recent logs:"
    docker logs --tail 30 "$NAME" 2>&1 | sed 's/^/    /' || true
    exit 1
fi

# ---------- summary / next steps ----------
echo ""
echo "========================================"
echo "Kokoro is running"
echo "========================================"
echo ""
echo "  API:     http://localhost:${PORT}"
echo "  Voices:  $(voices_url)"
echo "  Web UI:  http://localhost:${PORT}/web"
echo "  Docs:    http://localhost:${PORT}/docs"
echo ""
echo "Enable it in the TTSLite TTS server:"
if [ "$PORT" = "8880" ]; then
    echo "  KOKORO_ENABLED=true npm start"
    echo "  (or set engines.kokoro.enabled = true in config.js)"
else
    echo "  KOKORO_ENABLED=true KOKORO_URL=http://localhost:${PORT} npm start"
    echo "  (or set engines.kokoro.enabled = true and baseUrl in config.js)"
fi
echo ""
echo "Verify end-to-end:"
echo "  npm run test:engines        # should report Kokoro mode: REAL"
echo ""
echo "Manage this container:"
echo "  $0 --status                 # show status"
echo "  $0 --stop                   # stop & remove"
echo "  docker logs -f $NAME        # follow logs"
echo ""
