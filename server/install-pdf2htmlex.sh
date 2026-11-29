#!/bin/bash
#
# Install pdf2htmlEX using AppImage (simple, no build required)
#

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPIMAGE_NAME="pdf2htmlEX-0.18.8.rc1-master-20200630-Ubuntu-bionic-x86_64.AppImage"
APPIMAGE_URL="https://github.com/pdf2htmlEX/pdf2htmlEX/releases/download/v0.18.8.rc1/$APPIMAGE_NAME"
INSTALL_PATH="$SCRIPT_DIR/pdf2htmlEX"

echo "========================================"
echo "pdf2htmlEX AppImage Installation"
echo "========================================"

# Check if already installed
if [ -x "$INSTALL_PATH" ]; then
    echo "pdf2htmlEX already installed at $INSTALL_PATH"
    "$INSTALL_PATH" --version 2>/dev/null || true
    echo ""
    echo "To reinstall, remove it first: rm $INSTALL_PATH"
    exit 0
fi

# Download AppImage
echo "Downloading pdf2htmlEX AppImage..."
wget -q --show-progress -O "$INSTALL_PATH" "$APPIMAGE_URL"

# Make executable
chmod +x "$INSTALL_PATH"

echo ""
echo "========================================"
echo "Installation complete!"
echo "========================================"
echo ""
echo "Installed to: $INSTALL_PATH"
echo ""

# Test installation
echo "Testing installation..."
if "$INSTALL_PATH" --version 2>/dev/null; then
    echo ""
    echo "SUCCESS: pdf2htmlEX is working!"
else
    echo ""
    echo "Note: If you see FUSE errors, you may need to install fuse:"
    echo "  sudo apt install fuse libfuse2"
    echo ""
    echo "Or extract the AppImage:"
    echo "  cd $SCRIPT_DIR"
    echo "  ./pdf2htmlEX --appimage-extract"
    echo "  ln -sf squashfs-root/AppRun pdf2htmlEX"
fi
