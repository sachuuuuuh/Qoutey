# Development

This document covers the architecture, module boundaries, test harness and the
GNOME 50 APIs the extension relies on.

## Targets

| Component | Version used |
| --- | --- |
| GNOME Shell | 50.1 |
| GJS | 1.88 |
| GTK | 4.22 |
| libadwaita | 1.9 |
| GLib | 2.88 |

The extension uses ES modules (`import`/`export`) and no build step for the
JavaScript itself. The only compile step is `glib-compile-schemas` during
packaging.

## Module boundaries

The code is split so that the Shell process and the preferences process never
load each other's toolkit.

```
                   ┌──────────────────────┐
                   │ json-validator.js    │  pure JS
                   │ rotation-engine.js   │  pure JS
                   │ quote-format.js      │  pure JS
                   └──────────┬───────────┘
                              │
              ┌───────────────┼─────────────────┐
              │               │                 │
     ┌────────▼──────┐ ┌──────▼────────┐ ┌──────▼──────────┐
     │ quote-manager │ │ panel-        │ │ prefs-window.js │
     │ (Gio/GLib)    │ │ indicator.js  │ │ (GTK4/Adw)      │
     └────────┬──────┘ │ (St/Clutter)  │ └──────┬──────────┘
              │        └──────┬────────┘        │
        ┌─────▼─────┐  ┌──────▼──────┐   ┌──────▼──────┐
        │ extension │  │ extension   │   │ prefs.js    │
        │ (Shell)   │  │ (Shell)     │   │ (Adw host)  │
        └───────────┘  └─────────────┘   └─────────────┘
```

- **Shell process:** `extension.js`, `panel-indicator.js`, `quote-manager.js`,
  plus the three pure modules.
- **Preferences process:** `prefs.js`, `prefs-window.js`, `quote-manager.js`,
  plus the three pure modules.
- **Both:** `quote-manager.js` uses only Gio/GLib, so it is safe in both.
- **Forbidden:** the Shell files must not import GTK or Adw; the preferences
  files must not import St, Shell, Clutter or Meta. This is what lets the
  preferences window run outside GNOME Shell.

`prefs-window.js` exports `QuotePanelPreferencesView`, a `GObject.Object` that
populates an existing `Adw.PreferencesWindow`. When constructed without a
window it creates and owns one, which is how the Xvfb test exercises the whole
UI without importing `ExtensionPreferences`.

## Lifecycle

`extension.js` implements the required lifecycle:

1. `enable()`
   - creates a `QuoteManager` pointed at the bundled defaults inside the
     extension directory;
   - loads the user file (creating it from defaults only when missing);
   - creates a `QuoteRotator`;
   - connects the single GSettings `changed` handler;
   - starts the directory monitor;
   - calls `_applyAll()` to create the indicator and start rotation.
2. `disable()`
   - disconnects the settings handler;
   - removes the rotation timeout;
   - stops the file monitor and destroys the manager (cancelling any pending
     debounce timeout);
   - destroys the indicator (which removes it from the panel status area);
   - drops every reference so no work continues while disabled.

`_applyAll()` is guarded by an `_applying` flag. When it corrects a missing
active collection it writes the setting back, and the guard prevents a signal
feedback loop.

Panel placement uses `Main.panel.addToStatusArea(uuid, indicator, 0, box)`.
For the left box the container is moved to the end with
`set_child_above_sibling(container, null)` so it appears after *Activities*
rather than between Activities and the app menu. Moving the setting to another
box destroys and recreates the indicator, and GNOME Shell removes the old
status-area entry on destroy.

Rotation timers:

- Random and sequential use `GLib.timeout_add_seconds(interval)` and keep the
  source id so it can be removed.
- Daily uses `GLib.timeout_add_seconds(secondsUntilNextLocalMidnight())`; after
  firing it recomputes the next midnight, so DST changes are handled.
- The timer is not created at all when the extension is disabled, auto-rotate
  is off, or the active collection has fewer than two quotes.

## Pure logic and tests

`json-validator.js`, `rotation-engine.js` and `quote-format.js` have no GI
imports (or only data structures) and are tested directly with GJS:

```bash
./tests/run-tests.sh
```

The runner:

1. compiles the GSettings schema into a temporary directory;
2. sets `GSETTINGS_SCHEMA_DIR`, a temporary `XDG_CONFIG_HOME` and the keyfile
   GSettings backend so no real settings are touched;
3. runs each unit test file with `gjs -m`;
4. runs the preferences UI test under `xvfb-run` when available.

Test files:

| File | Covers |
| --- | --- |
| `tests/test-validator.js` | schema validation, sanitising, issue formatting |
| `tests/test-rotation.js` | random/sequential/daily selection, midnight maths, mode changes, preserving selection |
| `tests/test-format.js` | panel formatting and full-text formatting |
| `tests/test-manager.js` | default creation, non-overwrite, parse failures, import/export, backup, monitor reload, cleanup |
| `tests/test-settings.js` | schema defaults, ranges, enum values, persistence |
| `tests/test-prefs-ui.js` | window construction, settings round-trips, live preview, live reload, validation display, shutdown |

### Preference UI test

`tests/test-prefs-ui.js` calls `Gtk.init()` and `Adw.init()`, builds a
`QuotePanelPreferencesView`, presents it, and drives a real GLib main loop. It
changes GSettings and file contents, then asserts on widget state. It closes the
window at the end and verifies that monitoring stopped.

Run it manually with:

```bash
GSETTINGS_SCHEMA_DIR=... xvfb-run -a gjs -m tests/test-prefs-ui.js
```

### Headless Shell integration test

`tests/run-integration.sh` packages the extension, installs it into a temporary
`XDG_DATA_HOME`, enables it through a keyfile GSettings backend, and starts a
nested GNOME Shell:

```bash
dbus-run-session -- gnome-shell --headless \
    --virtual-monitor 1280x720 \
    --wayland-display quote-panel-test \
    --automation-script tests/integration-automation.js
```

The automation module runs inside the Shell and checks:

- the indicator exists in the expected panel box;
- the label text and accessible name are populated;
- settings changes (author, font size, collection, enabled) take effect;
- all nine panel placements land in the right section and order;
- long quotes use adaptive width, report truncation, and open the hover card;
- switching adaptive width off restores the fixed width;
- the menu exposes next/collection/preferences/toggle actions;
- editing the JSON file updates the panel through the file monitor;
- malformed JSON keeps the previous quote and surfaces a status message;
- disabling removes the indicator and timers, and re-enabling restores a single
  indicator.

The script throws on failure; the Shell exits non-zero. `run-integration.sh`
propagates that status and only prints output collected from the nested session.

> Integration testing requires GNOME Shell 50 with `gnome-shell-test-tool`
> support (`--automation-script`) and `dbus-run-session`. It does not touch the
> running desktop session.

## GNOME 50 API notes

Verified against the installed GNOME Shell 50.1 sources:

- `PanelMenu.Button` constructor: `_init(menuAlignment, nameText, dontCreateMenu)`.
- `Main.panel.addToStatusArea(role, indicator, position, box)` accepts `left`,
  `center` and `right`; duplicate roles throw. `position` is an insertion
  index, so finer placement is implemented by reordering the container with
  `set_child_at_index()` after insertion.
- A label's preferred width is clamped by the `max-width` style, so truncation
  cannot be detected from preferred sizes. Compare the widest Pango layout line
  with the label allocation instead.
- St's `ClutterText.get_layout()` does not apply ellipsizing until paint, and
  `create_layout()` is not introspected in GNOME 50.
- `PopupMenuItem`, `PopupSeparatorMenuItem`, `PopupSubMenuMenuItem` are in
  `resource:///org/gnome/shell/ui/popupMenu.js`.
- `St.Widget` exposes `tooltip-text` and `accessible-name` GObject properties;
  assign them as properties. `set_tooltip_text()` and
  `set_accessible_name()` are not available in GNOME 50.
- Ellipsizing a panel label: set `clutter_text.ellipsize` to
  `Pango.EllipsizeMode.END` and `clutter_text.single_line_mode = true`.
- `Gio.Settings` has no introspected `unbind`; connect and disconnect signals
  explicitly.
- `Gio.Settings.sync()` is a static method in GJS.
- GTK4 file dialogs use `Gtk.FileDialog` with async `open`/`save` and
  `open_finish`/`save_finish`. `set_filters()` requires a `Gio.ListModel`, not a
  JavaScript array.
- Confirmation dialogs use `Adw.AlertDialog` with
  `add_response`/`set_response_appearance`/`choose`/`choose_finish`.
- `Adw.PreferencesGroup.remove(row)` exists; `Adw.ExpanderRow` uses
  `add_row`/`remove`, not `remove_row`.

## Packaging

`tools/build.sh` runs `glib-compile-schemas` and then `gnome-extensions pack`.
Only `metadata.json`, `extension.js` and `prefs.js` are included by default, so
every other runtime file is passed with `--extra-source`:

```
json-validator.js quote-format.js rotation-engine.js quote-manager.js
panel-indicator.js prefs-window.js prefs.css stylesheet.css data docs
README.md LICENSE
```

The output is `dist/quote-panel@sachu.github.io.shell-extension.zip`.

## Installing during development

```bash
./tools/install.sh
```

This builds the ZIP, calls `gnome-extensions install --force`, and enables the
extension. On Wayland you must log out and back in after the first install (or
after changing `metadata.json`). JavaScript-only changes can be picked up by
disabling/enabling the extension, but the most reliable loop remains a fresh
nested Shell session.

## Debugging

Shell-side messages:

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell | grep -i 'quote panel'
```

Preferences can be launched independently:

```bash
gnome-extensions prefs quote-panel@sachu.github.io
```

Under Xvfb, use the test harness rather than launching a session. GJS prints
uncaught exceptions with stack traces, and an unhandled promise rejection in the
preferences process normally appears on stderr.

## Conventions

- 4-space indentation, single quotes, semicolons, trailing commas in multiline
  literals.
- `_private` methods and fields use a leading underscore, matching GNOME Shell.
- Comments explain *why*, not *what*.
- Every file carries an SPDX identifier.
- Keep the pure modules free of toolkit imports so the tests stay fast and
  runnable without a display.
