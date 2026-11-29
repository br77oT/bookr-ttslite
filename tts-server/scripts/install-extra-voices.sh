#!/bin/bash

# Piper TTS Additional Voices Installation Script
# Installs 10 extra high-quality voices (5 male, 5 female)

set -e

VOICES_DIR="${PIPER_VOICES_DIR:-$HOME/.local/share/piper-voices}"

echo "========================================"
echo "Piper TTS Extra Voices Installation"
echo "========================================"
echo ""
echo "This script installs 10 additional voices:"
echo "  - 5 Male voices"
echo "  - 5 Female voices"
echo ""

# Check if piper is installed
if ! command -v piper &> /dev/null; then
    echo "[ERROR] Piper is not installed. Run install-piper.sh first."
    exit 1
fi

# Create voices directory
mkdir -p "$VOICES_DIR"
echo "Voices directory: $VOICES_DIR"
echo ""

# Voice URLs from Hugging Face
BASE_URL="https://huggingface.co/rhasspy/piper-voices/resolve/main"

# Male voices (5)
declare -A MALE_VOICES=(
    ["en_US-joe-medium"]="en/en_US/joe/medium"
    ["en_US-ryan-medium"]="en/en_US/ryan/medium"
    ["en_US-kusal-medium"]="en/en_US/kusal/medium"
    ["en_GB-aru-medium"]="en/en_GB/aru/medium"
    ["en_GB-northern_english_male-medium"]="en/en_GB/northern_english_male/medium"
)

# Female voices (5)
declare -A FEMALE_VOICES=(
    ["en_GB-alba-medium"]="en/en_GB/alba/medium"
    ["en_GB-cori-medium"]="en/en_GB/cori/medium"
    ["en_GB-jenny_dioco-medium"]="en/en_GB/jenny_dioco/medium"
    ["en_GB-semaine-medium"]="en/en_GB/semaine/medium"
    ["en_US-libritts_r-medium"]="en/en_US/libritts_r/medium"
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
        curl -L --progress-bar -o "$onnx_file" "${BASE_URL}/${path}/${name}.onnx"
        if [ $? -ne 0 ] || [ ! -s "$onnx_file" ]; then
            echo "[ERROR] Failed to download $name.onnx"
            rm -f "$onnx_file"
            return 1
        fi
    fi

    # Download JSON config
    if [ ! -f "$json_file" ]; then
        curl -L -s -o "$json_file" "${BASE_URL}/${path}/${name}.onnx.json"
        if [ $? -ne 0 ] || [ ! -s "$json_file" ]; then
            echo "[ERROR] Failed to download $name.onnx.json"
            rm -f "$json_file"
            return 1
        fi
    fi

    echo "[OK] $name installed"
    return 0
}

echo "========================================"
echo "Installing Male Voices (5)"
echo "========================================"
echo ""

for voice in "${!MALE_VOICES[@]}"; do
    download_voice "$voice" "${MALE_VOICES[$voice]}"
done

echo ""
echo "========================================"
echo "Installing Female Voices (5)"
echo "========================================"
echo ""

for voice in "${!FEMALE_VOICES[@]}"; do
    download_voice "$voice" "${FEMALE_VOICES[$voice]}"
done

echo ""
echo "========================================"
echo "Installation Complete"
echo "========================================"
echo ""
echo "Voices installed in: $VOICES_DIR"
echo ""
echo "Male voices installed:"
echo "  - en_US-joe-medium        (American male)"
echo "  - en_US-ryan-medium       (American male)"
echo "  - en_US-kusal-medium      (American male)"
echo "  - en_GB-aru-medium        (British male)"
echo "  - en_GB-northern_english_male-medium (Northern British male)"
echo ""
echo "Female voices installed:"
echo "  - en_GB-alba-medium       (Scottish female)"
echo "  - en_GB-cori-medium       (British female)"
echo "  - en_GB-jenny_dioco-medium (British female)"
echo "  - en_GB-semaine-medium    (British female)"
echo "  - en_US-libritts_r-medium (American female, multi-speaker)"
echo ""
echo "All installed voices:"
ls -1 "$VOICES_DIR"/*.onnx 2>/dev/null | while read f; do
    basename "$f" .onnx
done

echo ""
echo "Test a voice with:"
echo "  echo 'Hello world' | piper --model $VOICES_DIR/en_US-joe-medium.onnx --output_file test.wav"
echo ""
