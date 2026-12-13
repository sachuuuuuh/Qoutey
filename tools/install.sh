#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Build, install and enable the extension for the current user.
set -euo pipefail

cd "$(dirname "$0")/.."

UUID="quote-panel@sachu.github.io"
ZIP="dist/$UUID.shell-extension.zip"

./tools/build.sh

echo
echo "Installing $ZIP"
gnome-extensions install --force "$ZIP"

if gnome-extensions enable "$UUID"; then
    echo
    echo "Enabled $UUID."
else
    echo
    echo "The bundle was installed but could not be enabled automatically."
    echo "Enable it from the Extensions application after logging in."
fi

echo
echo "Log out and back in for the extension to load."
echo "On Wayland, restarting GNOME Shell alone is not enough."
