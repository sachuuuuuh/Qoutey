#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Build a distributable extension bundle in dist/.
set -euo pipefail

cd "$(dirname "$0")/.."

UUID="quote-panel@sachu.github.io"
OUT_DIR="dist"
ZIP="$OUT_DIR/$UUID.shell-extension.zip"

if ! command -v gnome-extensions >/dev/null 2>&1; then
    echo "gnome-extensions is required to build the bundle." >&2
    exit 1
fi

mkdir -p "$OUT_DIR"

glib-compile-schemas schemas
rm -f "$ZIP"

gnome-extensions pack --force \
    --out-dir="$OUT_DIR" \
    --extra-source=json-validator.js \
    --extra-source=quote-format.js \
    --extra-source=rotation-engine.js \
    --extra-source=quote-manager.js \
    --extra-source=panel-indicator.js \
    --extra-source=prefs-window.js \
    --extra-source=prefs.css \
    --extra-source=stylesheet.css \
    --extra-source=data \
    --extra-source=docs \
    --extra-source=README.md \
    --extra-source=LICENSE \
    .

echo
echo "Built $ZIP"
