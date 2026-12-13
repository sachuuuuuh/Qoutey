# Quote Panel

A small, native GNOME Shell extension that shows a quote, reminder or any
custom text in the top panel. Quotes live in a plain JSON file that you own,
so the extension works entirely offline and never sends anything anywhere.

![GNOME Shell 50](https://img.shields.io/badge/GNOME%20Shell-50-blue)
![License](https://img.shields.io/badge/license-GPL--2.0--or--later-green)

## Features

- One quote at a time in the top panel, with nine placement choices across the
  left, centre and right sections.
- Adaptive width: long quotes grow into free panel space instead of always
  stopping at a fixed width.
- A hover card that shows the full quote and author when the panel text is
  shortened — and stays out of the way for short quotes.
- Collections of quotes with optional authors and categories.
- Random, sequential and daily rotation.
- Intervals from 30 seconds to 60 minutes.
- Manual **Next quote** from the panel menu.
- Your quote file is watched for changes and reloaded automatically.
- Import and export JSON collections from the preferences window.
- A live preview of the panel item while you change settings.
- Native GTK4/libadwaita preferences, no web views or bundled runtimes.

## Requirements

- GNOME Shell **50** (tested on Ubuntu 26.04 with GNOME Shell 50.1).
- Wayland or X11. The extension itself does not care; GNOME 50 sessions are
  Wayland by default.
- `gjs`, `glib` and `libadwaita`, all present in a standard GNOME installation.

## Installation

### From a release

Download `quote-panel@sachu.github.io.shell-extension.zip` from the
[Releases page](https://github.com/sachuuuuuh/Qoutey/releases), then:

```bash
gnome-extensions install --force quote-panel@sachu.github.io.shell-extension.zip
```

Then log out and back in (on Wayland a Shell restart is not enough), and enable
the extension:

```bash
gnome-extensions enable quote-panel@sachu.github.io
```

You can also enable it from the **Extensions** application.

### From source, for development

```bash
./tools/install.sh          # installs and enables the extension
./tools/build.sh            # only builds dist/*.zip
```

`tools/install.sh` builds the bundle and installs it into your user data
directory. Log out and back in after installing for the first time.

## Usage

Click the quote in the top panel to open its menu:

- **Next quote** changes the quote immediately.
- **Collection** switches the active collection.
- **Reload quotes** re-reads the JSON file.
- **Preferences** opens the settings window.
- **Hide quote panel** / **Show quote panel** toggles the panel item without
  disabling the extension.

When the panel item is hidden, a small information icon remains so the menu is
still reachable. Setting *Show quote in the panel* back on restores the quote.

### Placement

*Preferences → Appearance → Position* offers nine choices:

| Section | Choices |
| --- | --- |
| Left | before Activities, after Activities, end of section |
| Centre | left, middle, right |
| Right | start of section, middle, end of section |

The panel is made of three sections. Each choice sets both the section and the
quote's order among that section's items, so it stays predictable when other
extensions or status icons are present.

### Long quotes

The panel has finite room, so a quote that does not fit is shortened with an
ellipsis. Two options keep it readable without looking broken:

- **Use free panel space** (on by default) lets the label widen into unused
  space, up to a balanced maximum, instead of stopping at 420 px.
- **Show the full quote on hover** (on by default) opens a small card below the
  panel with the complete text and author. It appears only when the text is
  actually shortened, so short quotes never trigger a popup.

The full text is always available in the panel menu and in the accessibility
name, even with both options turned off.

### Quote data

On first run the extension creates:

```
~/.config/quote-panel/quotes.json
```

from the bundled defaults. It never overwrites an existing file. Edit that file
with any text editor; the panel reloads within about a second of saving. The
format is documented in [docs/JSON_FORMAT.md](docs/JSON_FORMAT.md).

A minimal file looks like this:

```json
{
  "version": 1,
  "collections": [
    {
      "id": "personal",
      "name": "Personal",
      "quotes": [
        { "text": "Make the next step small enough to take.", "author": "Sachu" },
        { "text": "Breathe in.\nBreathe out.\nBegin again." }
      ]
    }
  ]
}
```

### Rotation modes

| Mode | Behaviour |
| --- | --- |
| **Random** | Picks a random quote and never repeats the previous one while more than one quote exists. |
| **Sequential** | Walks through the collection in file order and wraps at the end. |
| **Daily** | Keeps the same quote for the local day and changes at local midnight. |

In daily mode, **Next quote** changes the quote for the rest of the day without
editing the file. The override is kept in memory only.

With *Automatically change quotes* off, the quote changes only when you ask for
the next one.

### Import and export

The **Quotes** page in preferences can import and export JSON files.

- Imports are validated before anything is replaced. Invalid files are
  rejected and the current data is untouched.
- Before a successful import, the previous file is copied to
  `quotes.json.bak` in the same folder.
- Collections are **replaced**, not merged.
- You are asked to confirm the replacement, including the number of
  collections and quotes in the imported file.

Export writes a copy of the current file to the location you choose.

### Validation

The preferences window shows the status of the current file and expands the
details of any errors or warnings. Errors in individual quotes are reported,
and the usable quotes are still loaded so the panel does not go blank. If the
whole file cannot be parsed, the extension keeps showing the last valid data
until the file is fixed.

## Settings

All settings live in `org.gnome.shell.extensions.quote-panel`. The preferences
window is the safe way to change them.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `enabled` | bool | `true` | Show the quote text |
| `active-collection` | string | `inspiration` | Collection id to display |
| `rotation-mode` | string | `random` | `random`, `sequential` or `daily` |
| `rotation-interval` | int | `300` | Seconds between changes, 30–3600 |
| `auto-rotate` | bool | `true` | Rotate without manual input |
| `position` | string | `right` | Section and order, see *Placement* |
| `adaptive-width` | bool | `true` | Grow into free panel space |
| `hover-preview` | bool | `true` | Show the full quote on hover |
| `font-size` | int | `11` | Panel font size in points, 8–24 |
| `show-author` | bool | `true` | Append authors |

## Privacy

Quote Panel makes no network requests. It reads and writes local files and
stores settings in GSettings. There are no analytics, accounts or external
services.

## Troubleshooting

**The quote is not in the panel.**
Make sure the extension is enabled (`gnome-extensions list --enabled`), then log
out and back in. On Wayland, extensions cannot be reloaded by restarting the
Shell alone.

**The data file was not created.**
Check that `~/.config` is writable. The error is also visible on the **Quotes**
page in preferences.

**A save broke the display.**
The panel keeps the last valid data. Fix the JSON and wait a moment, or use
**Reload quotes** in the menu. The **Quotes** page shows exactly which entry is
invalid.

**Where are the logs?**

```bash
journalctl --user -f -o cat /usr/bin/gnome-shell
```

The extension only logs problems with quote data, and only when the message
changes.

## Development

```bash
./tests/run-tests.sh                 # unit tests + preferences UI (Xvfb)
./tests/run-tests.sh --no-ui         # unit tests only
./tests/run-tests.sh --integration   # nested headless GNOME Shell test
./tools/build.sh
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the architecture, module
boundaries, test harness details and GNOME 50 API notes.

## Project layout

```
extension.js          Shell lifecycle and settings wiring
panel-indicator.js    St/PanelMenu panel button and menu
prefs.js              ExtensionPreferences entry point
prefs-window.js       GTK4/libadwaita preferences UI
quote-manager.js      File loading, import/export, monitoring
json-validator.js     Pure validation and sanitising
rotation-engine.js    Pure quote selection logic
quote-format.js       Pure display formatting
schemas/              GSettings schema
data/                 Bundled default collections
tests/                GJS unit tests, Xvfb UI test, Shell integration test
tools/                Build and install scripts
docs/                 JSON format and development notes
```

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
