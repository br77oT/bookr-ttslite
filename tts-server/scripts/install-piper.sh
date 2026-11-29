#!/bin/bash

# Piper TTS Installation Script
# Installs Piper and downloads 3 high-quality voices

set -e

VOICES_DIR="${PIPER_VOICES_DIR:-$HOME/.local/share/piper-voices}"
PIPER_VERSION="2023.11.14-2"

echo "========================================"
echo "Piper TTS Installation Script"
echo "========================================"
echo ""

# Check if piper is already installed
if command -v piper &> /dev/null; then
    echo "[OK] Piper is already installed: $(which piper)"
    piper --version 2>/dev/null || true
else
    echo "[INFO] Installing Piper..."

    # Try pip install first
    if command -v pip &> /dev/null; then
        echo "Installing via pip..."
        pip install piper-tts
    elif command -v pip3 &> /dev/null; then
        echo "Installing via pip3..."
        pip3 install piper-tts
    else
        echo "[ERROR] pip not found. Please install Python pip first:"
        echo "  sudo apt install python3-pip"
        exit 1
    fi

    # Verify installation
    if command -v piper &> /dev/null; then
        echo "[OK] Piper installed successfully"
    else
        echo "[ERROR] Piper installation failed"
        exit 1
    fi
fi

echo ""
echo "========================================"
echo "Installing Voices"
echo "========================================"
echo ""

# Create voices directory
mkdir -p "$VOICES_DIR"
echo "Voices directory: $VOICES_DIR"
echo ""

# Voice URLs from Hugging Face
BASE_URL="https://huggingface.co/rhasspy/piper-voices/resolve/main"

# List of voices to install (high quality, natural sounding)
declare -A VOICES=(
    ["en_US-lessac-medium"]="en/en_US/lessac/medium"
    ["en_US-amy-medium"]="en/en_US/amy/medium"
    ["en_GB-alan-medium"]="en/en_GB/alan/medium"
)

download_voice() {
    local name=$1
    local path=$2
    local onnx_file="$VOICES_DIR/${name}.onnx"
    local json_file="$VOICES_DIR/${name}.onnx.json"

    if [ -f "$onnx_file" ] && [ -f "$json_file" ]; then
        echo "[OK] $name already installed"
        return 0
    fi

    echo "[DOWNLOAD] $name..."

    # Download ONNX model
    if [ ! -f "$onnx_file" ]; then
        curl -L -o "$onnx_file" "${BASE_URL}/${path}/${name}.onnx" 2>/dev/null
        if [ $? -ne 0 ]; then
            echo "[ERROR] Failed to download $name.onnx"
            rm -f "$onnx_file"
            return 1
        fi
    fi

    # Download JSON config
    if [ ! -f "$json_file" ]; then
        curl -L -o "$json_file" "${BASE_URL}/${path}/${name}.onnx.json" 2>/dev/null
        if [ $? -ne 0 ]; then
            echo "[ERROR] Failed to download $name.onnx.json"
            rm -f "$json_file"
            return 1
        fi
    fi

    echo "[OK] $name installed"
    return 0
}

# Download each voice
for voice in "${!VOICES[@]}"; do
    download_voice "$voice" "${VOICES[$voice]}"
done

echo ""
echo "========================================"
echo "Installation Complete"
echo "========================================"
echo ""
echo "Voices installed in: $VOICES_DIR"
echo ""
echo "Installed voices:"
ls -1 "$VOICES_DIR"/*.onnx 2>/dev/null | while read f; do
    basename "$f" .onnx
done

echo ""
echo "To use with TTS Server, update config.js:"
echo "  voicesDir: '$VOICES_DIR'"
echo ""
echo "Test with:"
echo "  echo 'Hello world' | piper --model $VOICES_DIR/en_US-lessac-medium.onnx --output_file test.wav"
echo ""
