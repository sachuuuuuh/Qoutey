// SPDX-License-Identifier: GPL-2.0-or-later
//
// Exercises the real prefs.js entry point the way GNOME Shell's
// ExtensionPrefsDialog does: instantiate the default export with extension
// metadata and call fillPreferencesWindow(window).

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

const PROJECT_DIR = GLib.path_get_dirname(
    Gio.File.new_for_uri(import.meta.url).get_path());

const SHELL_RESOURCE =
    '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource';

const PROJECT_ROOT = GLib.path_get_dirname(PROJECT_DIR);
const SCHEMA_DIR = GLib.getenv('GSETTINGS_SCHEMA_DIR');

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

function wait(ms) {
    return new Promise(resolve =>
        GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
}

function copyFile(source, targetDir) {
    const sourceFile = Gio.File.new_for_path(source);
    const target = Gio.File.new_for_path(
        GLib.build_filenamev([targetDir, GLib.path_get_basename(source)]));
    sourceFile.copy(target, Gio.FileCopyFlags.OVERWRITE, null, null);
}

function prepareExtensionDir(tempRoot) {
    const dir = GLib.build_filenamev([tempRoot, 'extension']);
    GLib.mkdir_with_parents(GLib.build_filenamev([dir, 'schemas']), 0o755);
    GLib.mkdir_with_parents(GLib.build_filenamev([dir, 'data']), 0o755);

    for (const file of [
        'prefs.js', 'prefs-window.js', 'quote-manager.js',
        'json-validator.js', 'rotation-engine.js', 'quote-format.js',
        'prefs.css', 'metadata.json',
    ]) {
        copyFile(GLib.build_filenamev([PROJECT_ROOT, file]), dir);
    }

    copyFile(
        GLib.build_filenamev([PROJECT_ROOT, 'data', 'default-quotes.json']),
        GLib.build_filenamev([dir, 'data']));

    if (!SCHEMA_DIR) {
        throw new Error('GSETTINGS_SCHEMA_DIR is not set');
    }
    copyFile(
        GLib.build_filenamev([SCHEMA_DIR, 'gschemas.compiled']),
        GLib.build_filenamev([dir, 'schemas']));

    return dir;
}

async function main() {
    Gtk.init();
    Adw.init();

    // Plain gjs has not registered GNOME Shell's GResource. The real prefs
    // process runs inside it. Register the installed resource so that
    // import 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js'
    // resolves exactly as it does in the desktop session.
    if (!GLib.file_test(SHELL_RESOURCE, GLib.FileTest.EXISTS))
        throw new Error(`GNOME Shell prefs resource not found: ${SHELL_RESOURCE}`);
    Gio.resources_register(Gio.Resource.load(SHELL_RESOURCE));

    const {default: QuotePanelPreferences} = await import('../prefs.js');

    const tempRoot = GLib.dir_make_tmp('quote-panel-prefs-entry-XXXXXX');
    const extensionDir = prepareExtensionDir(tempRoot);

    const metadataFile = Gio.File.new_for_path(
        GLib.build_filenamev([extensionDir, 'metadata.json']));
    const [, metadataBytes] = metadataFile.load_contents(null);
    const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));

    const dir = Gio.File.new_for_path(extensionDir);
    const prefs = new QuotePanelPreferences({
        ...metadata,
        dir,
        path: extensionDir,
    });

    const window = new Adw.PreferencesWindow({
        title: metadata.name,
        search_enabled: false,
    });

    print('\n▶ preferences entry point');
    await prefs.fillPreferencesWindow(window);
    window.present();
    await wait(400);

    check(window.visible_page !== null,
        'fillPreferencesWindow adds at least one page');

    const view = window.quotePanelPreferencesView;
    check(view !== undefined, 'controller is attached to the window');
    if (!view) {
        window.close();
        return failures;
    }

    check(view._collectionRows.length >= 4,
        'bundled collections are listed');
    check(view._previewPanelLabel.label.length > 0,
        'preview shows a quote');
    check(view._settings !== null, 'settings use the extension schema');

    const value = view._settings.get_int('font-size');
    view._fontRow.value = value === 11 ? 12 : 11;
    await wait(100);
    check(view._settings.get_int('font-size') !== value,
        'entry point settings are writable');

    window.close();
    await wait(250);
    check(view._destroyed, 'closing the window shuts the controller down');

    return failures;
}

let exitCode = 2;
const loop = GLib.MainLoop.new(null, false);
main().then(failuresCount => {
    print(`\nResults: ${checks - failuresCount} passed, ${failuresCount} failed`);
    exitCode = failuresCount > 0 ? 1 : 0;
    loop.quit();
}).catch(error => {
    print(`\nFATAL: ${error.message}\n${error.stack ?? ''}`);
    exitCode = 2;
    loop.quit();
});
loop.run();
imports.system.exit(exitCode);
