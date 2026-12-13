#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Run the extension in a nested, headless GNOME Shell and verify the real
# lifecycle. Nothing in the running desktop session is touched: the script uses
# a temporary HOME, config, data and runtime directory, and its own D-Bus
# session.
set -uo pipefail

cd "$(dirname "$0")/.."

UUID="quote-panel@sachu.github.io"
AUTOMATION="$(pwd)/tests/integration-automation.js"
ZIP="$(pwd)/dist/$UUID.shell-extension.zip"

for tool in dbus-run-session gnome-shell gnome-extensions; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "Missing required tool: $tool" >&2
        exit 2
    fi
done

echo "Building the extension bundle…"
if ! ./tools/build.sh >/tmp/quote-panel-build.log 2>&1; then
    cat /tmp/quote-panel-build.log >&2
    exit 2
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/quote-panel-integration.XXXXXX")
cleanup() {
    rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p \
    "$WORK/home" \
    "$WORK/config/glib-2.0/settings" \
    "$WORK/data" \
    "$WORK/cache" \
    "$WORK/runtime"
chmod 700 "$WORK/runtime"

cat >"$WORK/config/glib-2.0/settings/keyfile" <<EOF
[org/gnome/shell]
enabled-extensions = ["$UUID"]
EOF

LOG="$WORK/shell.log"
STATUS_FILE="$WORK/status"

echo "Starting a nested headless GNOME Shell…"
dbus-run-session -- env \
    HOME="$WORK/home" \
    XDG_CONFIG_HOME="$WORK/config" \
    XDG_DATA_HOME="$WORK/data" \
    XDG_CACHE_HOME="$WORK/cache" \
    XDG_RUNTIME_DIR="$WORK/runtime" \
    GSETTINGS_BACKEND=keyfile \
    GIO_USE_VFS=local \
    NO_AT_BRIDGE=1 \
    bash -c '
        zip_path="$1"
        log_path="$2"
        automation="$3"
        status_path="$4"

        gnome-extensions install --force "$zip_path" >>"$log_path" 2>&1
        install_status=$?
        if [ "$install_status" -ne 0 ]; then
            echo "INSTALL_FAILED=$install_status" >>"$log_path"
            echo "$install_status" >"$status_path"
            exit "$install_status"
        fi

        timeout 150 gnome-shell \
            --headless \
            --virtual-monitor 1280x720 \
            --wayland-display quote-panel-integration \
            --automation-script "$automation" \
            >>"$log_path" 2>&1
        echo $? >"$status_path"
    ' _ "$ZIP" "$LOG" "$AUTOMATION" "$STATUS_FILE" 2>>"$LOG"

SHELL_STATUS=$(cat "$STATUS_FILE" 2>/dev/null || echo 99)

# Show only the meaningful lines from the session.
grep -E '^TEST (PASS|FAIL|RESULT|INFO)|INSTALL_FAILED|Script failed|Gjs-ERROR|JS ERROR' \
    "$LOG" | sed 's/^/  /'

if ! grep -q '^TEST RESULT' "$LOG"; then
    echo
    echo "The automation script did not finish. Last lines from the session:"
    tail -40 "$LOG" | sed 's/^/  /'
fi

echo
if [ "$SHELL_STATUS" -eq 0 ] && grep -q '^TEST RESULT' "$LOG" &&
    ! grep -q '^TEST FAIL' "$LOG"; then
    echo "Integration test passed."
    exit 0
fi

echo "Integration test failed (gnome-shell exit $SHELL_STATUS)." >&2
exit 1
