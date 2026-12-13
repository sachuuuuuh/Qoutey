// SPDX-License-Identifier: GPL-2.0-or-later
// Preferences UI test. Runs under Xvfb with GTK4 + libadwaita.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {QuoteManager} from '../quote-manager.js';
import {QuotePanelPreferencesView} from '../prefs-window.js';

const SCHEMA_ID = 'org.gnome.shell.extensions.quote-panel';

let failures = 0;
let checks = 0;

function check(condition, message) {
    checks++;
    if (condition) {
        print(`  ✓ ${message}`);
    } else {
        failures++;
        print(`  ✗ ${message}`);
    }
}

function checkEqual(actual, expected, message) {
    check(actual === expected,
        `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function wait(ms) {
    return new Promise(resolve => {
        GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve);
    });
}

function writeFile(path, text) {
    const file = Gio.File.new_for_path(path);
    const parent = file.get_parent();
    if (parent && !parent.query_exists(null))
        parent.make_directory_with_parents(null);
    file.replace_contents(
        new TextEncoder().encode(text), null, false,
        Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

const DOCUMENT = {
    version: 1,
    collections: [
        {
            id: 'alpha',
            name: 'Alpha Collection',
            quotes: [
                {text: 'Alpha one', author: 'Author A'},
                {text: 'Alpha two', author: 'Author B'},
            ],
        },
        {
            id: 'beta',
            name: 'Beta Collection',
            quotes: [
                {text: 'Beta one', author: 'Author C'},
            ],
        },
    ],
};

async function main() {
    Gtk.init();
    Adw.init();

    const dir = GLib.dir_make_tmp('quote-panel-prefs-test-XXXXXX');
    const quotesPath = GLib.build_filenamev([dir, 'quotes.json']);
    writeFile(quotesPath, JSON.stringify(DOCUMENT, null, 2));

    const settings = new Gio.Settings({schema_id: SCHEMA_ID});
    settings.delay();
    settings.set_boolean('enabled', true);
    settings.set_string('active-collection', 'alpha');
    settings.set_string('rotation-mode', 'sequential');
    settings.set_int('rotation-interval', 300);
    settings.set_boolean('auto-rotate', true);
    settings.set_string('position', 'right');
    settings.set_int('font-size', 11);
    settings.set_boolean('show-author', true);
    settings.apply();
    Gio.Settings.sync();

    const manager = new QuoteManager({
        defaultFilePath: null,
        quotesPath,
        logger: {warn() {}, error() {}},
    });
    manager.load();

    const view = new QuotePanelPreferencesView({settings, manager});
    const window = view.window;
    print('\n▶ preferences UI');
    window.present();
    await wait(400);

    check(window.get_visible(), 'window is visible');
    checkEqual(view._collectionRows.length, 2, 'both collections listed');
    checkEqual(view._modeRow.selected, 1, 'mode row reflects sequential');
    check(view._previewPanelLabel.label.length > 0, 'preview has a quote');
    check(view._previewPanelLabel.label.includes('—'),
        'preview includes the author by default');
    checkEqual(view._enabledRow.active, true, 'enabled switch reflects settings');

    // Settings changes flow into the UI.
    settings.set_string('rotation-mode', 'daily');
    Gio.Settings.sync();
    await wait(150);
    checkEqual(view._modeRow.selected, 2, 'mode row follows external change');
    checkEqual(view._intervalRow.sensitive, false,
        'interval is insensitive in daily mode');
    checkEqual(view._dailyHintRow.visible, true, 'daily hint appears');

    settings.set_string('rotation-mode', 'random');
    settings.set_boolean('show-author', false);
    Gio.Settings.sync();
    await wait(150);
    check(!view._previewPanelLabel.label.includes('—'),
        'preview hides the author when disabled');
    checkEqual(view._intervalRow.sensitive, true,
        'interval is sensitive again');

    // Active collection change updates the preview.
    settings.set_string('active-collection', 'beta');
    Gio.Settings.sync();
    await wait(150);
    check(view._previewPanelLabel.label.includes('Beta one'),
        'preview follows the active collection');
    checkEqual(view._collectionRow.selected, 1,
        'collection combo follows settings');

    // UI change writes to settings.
    view._authorRow.active = true;
    await wait(100);
    checkEqual(settings.get_boolean('show-author'), true,
        'switch writes back to settings');

    view._modeRow.selected = 2;
    await wait(100);
    checkEqual(settings.get_string('rotation-mode'), 'daily',
        'combo writes back to settings');

    // Live reload from disk updates the collections list.
    writeFile(quotesPath, JSON.stringify({
        version: 1,
        collections: [{
            id: 'gamma',
            name: 'Gamma Collection',
            quotes: [{text: 'Gamma one', author: 'Author G'}],
        }],
    }));
    let waited = 0;
    while (waited < 2500 && view._collectionRows.length !== 1)
        await wait(100), waited += 100;
    checkEqual(view._collectionRows.length, 1,
        'file monitor rebuilds the collection list');
    checkEqual(view._statusRow.title, 'All good', 'status reports healthy data');

    // Invalid data keeps the sheet useful and reports the problem.
    writeFile(quotesPath, '{broken json');
    waited = 0;
    while (waited < 2500 && view._statusRow.title !== 'Needs attention')
        await wait(100), waited += 100;
    checkEqual(view._statusRow.title, 'Needs attention',
        'invalid JSON is surfaced in the status row');
    checkEqual(view._collectionRows.length, 1,
        'last good collections remain visible');

    // Reload button path.
    writeFile(quotesPath, JSON.stringify(DOCUMENT));
    view._reloadQuotes();
    await wait(200);
    checkEqual(view._collectionRows.length, 2, 'manual reload repopulates');

    // Font size and position writes.
    view._fontRow.value = 14;
    await wait(100);
    checkEqual(settings.get_int('font-size'), 14, 'font size writes to settings');
    view._positionRow.selected = 0;
    await wait(100);
    checkEqual(settings.get_string('position'), 'left-start',
        'position writes to settings');
    view._positionRow.selected = 8;
    await wait(100);
    checkEqual(settings.get_string('position'), 'right-end',
        'right-end position writes to settings');

    window.close();
    await wait(250);
    check(!manager.isMonitoring, 'closing the window stops monitoring');

    for (const key of settings.settings_schema.list_keys())
        settings.reset(key);
    settings.apply();
    Gio.Settings.sync();

    manager.destroy();
    return failures;
}

let exitCode = 2;
const loop = GLib.MainLoop.new(null, false);
main().then(failures => {
    print(`\nResults: ${checks - failures} passed, ${failures} failed`);
    exitCode = failures > 0 ? 1 : 0;
    loop.quit();
}).catch(error => {
    print(`\nFATAL: ${error.message}\n${error.stack ?? ''}`);
    exitCode = 2;
    loop.quit();
});
loop.run();
imports.system.exit(exitCode);
