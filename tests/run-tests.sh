#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Run the automated test suite.
#
#   ./tests/run-tests.sh              # unit tests + preferences UI (if Xvfb)
#   ./tests/run-tests.sh --no-ui      # unit tests only
#   ./tests/run-tests.sh --integration  # also run the nested Shell test
#
set -uo pipefail

cd "$(dirname "$0")/.."

NO_UI=0
RUN_INTEGRATION=0
for arg in "$@"; do
    case "$arg" in
        --no-ui) NO_UI=1 ;;
        --integration) RUN_INTEGRATION=1 ;;
        -h|--help)
            echo "Usage: $0 [--no-ui] [--integration]"
            exit 0
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 2
            ;;
    esac
done

WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/quote-panel-tests.XXXXXX")
cleanup() {
    rm -rf "$WORK_DIR"
}
trap cleanup EXIT

SCHEMA_DIR="$WORK_DIR/schemas"
mkdir -p "$SCHEMA_DIR"
cp schemas/*.gschema.xml "$SCHEMA_DIR/"
if ! glib-compile-schemas "$SCHEMA_DIR"; then
    echo "Could not compile the GSettings schema." >&2
    exit 2
fi

export GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR"
export GSETTINGS_BACKEND=keyfile
export XDG_CONFIG_HOME="$WORK_DIR/config"
mkdir -p "$XDG_CONFIG_HOME"

# The preferences entry-point test imports the same resource module GNOME
# Shell's preferences dialog imports. It needs Shell's private Shew typelib and
# libraries, which are not on the default search path of a plain gjs process.
if [ -d /usr/lib/gnome-shell/girepository-1.0 ]; then
    export GI_TYPELIB_PATH="/usr/lib/gnome-shell/girepository-1.0${GI_TYPELIB_PATH:+:$GI_TYPELIB_PATH}"
    export LD_LIBRARY_PATH="/usr/lib/gnome-shell${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

FAILED=0
RAN=0

run_test() {
    local label="$1"
    shift
    RAN=$((RAN + 1))
    echo
    echo "════════════════════════════════════════════════════════"
    echo "  $label"
    echo "════════════════════════════════════════════════════════"
    if ! "$@"; then
        FAILED=$((FAILED + 1))
        echo "  ✗ $label failed"
    fi
}

run_test "Validator" gjs -m tests/test-validator.js
run_test "Rotation engine" gjs -m tests/test-rotation.js
run_test "Quote formatting" gjs -m tests/test-format.js
run_test "Quote manager" gjs -m tests/test-manager.js
run_test "GSettings schema" gjs -m tests/test-settings.js

if [ "$NO_UI" -eq 0 ]; then
    if command -v xvfb-run >/dev/null 2>&1; then
        run_test "Preferences UI (Xvfb)" xvfb-run -a gjs -m tests/test-prefs-ui.js
        run_test "Preferences entry point (Xvfb)" \
            xvfb-run -a gjs -m tests/test-prefs-entry.js
    else
        echo
        echo "⚠ xvfb-run not found; skipping the preferences UI tests."
    fi
fi

if [ "$RUN_INTEGRATION" -eq 1 ]; then
    if [ -x tests/run-integration.sh ]; then
        run_test "GNOME Shell integration (headless)" tests/run-integration.sh
    else
        echo
        echo "⚠ tests/run-integration.sh not found; skipping integration."
    fi
fi

echo
echo "════════════════════════════════════════════════════════"
if [ "$FAILED" -eq 0 ]; then
    echo "  All $RAN test file(s) passed."
else
    echo "  $FAILED of $RAN test file(s) failed."
fi
echo "════════════════════════════════════════════════════════"

exit $([ "$FAILED" -eq 0 ] && echo 0 || echo 1)
