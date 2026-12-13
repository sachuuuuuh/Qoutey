// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for quote-manager.js (file loading, import/export, monitoring).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {suite, test, assert, assertEqual, assertMatch, exit} from './test-helpers.js';
import {QuoteManager, getBackupPath} from '../quote-manager.js';

const quietLogger = {
    warn() {},
    error() {},
    log() {},
};

function makeTempDir() {
    return GLib.dir_make_tmp('quote-panel-test-XXXXXX');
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

function readFile(path) {
    const [ok, bytes] = Gio.File.new_for_path(path).load_contents(null);
    assert(ok, `could not read ${path}`);
    return new TextDecoder().decode(bytes);
}

function validDocument() {
    return {
        version: 1,
        collections: [
            {
                id: 'alpha',
                name: 'Alpha',
                quotes: [
                    {text: 'first', author: 'A'},
                    {text: 'second', author: 'B'},
                ],
            },
            {
                id: 'beta',
                name: 'Beta',
                quotes: [{text: 'third'}],
            },
        ],
    };
}

function makeManager(dir, {defaults = true, quotesPath = null} = {}) {
    const defaultPath = GLib.build_filenamev([dir, 'defaults.json']);
    if (defaults)
        writeFile(defaultPath, JSON.stringify(validDocument(), null, 2));
    return new QuoteManager({
        defaultFilePath: defaults ? defaultPath : null,
        quotesPath: quotesPath ?? GLib.build_filenamev([dir, 'quotes.json']),
        logger: quietLogger,
    });
}

suite('quote-manager');

test('creates the user file from bundled defaults when missing', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    const status = manager.load();
    assert(status.loaded);
    assert(status.ok, 'status should be ok');
    assert(status.created, 'should report creation');
    assert(Gio.File.new_for_path(manager.quotesPath).query_exists(null),
        'user file should exist');
    assertEqual(manager.collections.length, 2);
    assertEqual(manager.getQuoteCount(), 3);
    manager.destroy();
});

test('never overwrites an existing user file', () => {
    const dir = makeTempDir();
    const quotesPath = GLib.build_filenamev([dir, 'quotes.json']);
    const custom = {
        version: 1,
        collections: [{id: 'mine', quotes: [{text: 'custom'}]}],
    };
    writeFile(quotesPath, JSON.stringify(custom));

    const manager = makeManager(dir);
    manager.load();
    const onDisk = JSON.parse(readFile(quotesPath));
    assertEqual(onDisk.collections[0].id, 'mine',
        'existing content must be preserved');
    assertEqual(manager.collections[0].id, 'mine');
    manager.destroy();
});

test('loads collections and resolves the active collection', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();
    assertEqual(manager.getCollection('beta').name, 'Beta');
    assertEqual(manager.getActiveCollection('beta').id, 'beta');
    assertEqual(manager.getActiveCollection('missing').id, 'alpha',
        'falls back to first collection');
    assertEqual(manager.getCollection('nope'), null);
    manager.destroy();
});

test('keeps the last good data when JSON becomes invalid', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();
    const quotesPath = manager.quotesPath;

    writeFile(quotesPath, '{ not valid json');
    const status = manager.load();

    assert(!status.ok, 'status should report failure');
    assertEqual(status.errors.length, 1);
    assertMatch(status.errors[0].message, /Invalid JSON/);
    assertEqual(manager.collections.length, 2,
        'last good collections should remain');
    manager.destroy();
});

test('uses sanitized collections on partial validation errors', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();

    writeFile(manager.quotesPath, JSON.stringify({
        version: 1,
        collections: [{
            id: 'partial',
            quotes: [
                {text: 'kept'},
                {text: ''},
            ],
        }],
    }));

    const status = manager.load();
    assert(status.loaded);
    assert(!status.ok, 'errors mean the document is not fully valid');
    assertEqual(manager.collections[0].id, 'partial');
    assertEqual(manager.collections[0].quotes.length, 1);
    manager.destroy();
});

test('falls back to bundled data when the user file cannot be created', () => {
    // Point the user file into a path whose parent is an existing *file*,
    // which cannot become a directory.
    const dir = makeTempDir();
    const blocker = GLib.build_filenamev([dir, 'blocker']);
    writeFile(blocker, 'not a directory');

    const defaultPath = GLib.build_filenamev([dir, 'defaults.json']);
    writeFile(defaultPath, JSON.stringify(validDocument()));

    const manager = new QuoteManager({
        defaultFilePath: defaultPath,
        quotesPath: GLib.build_filenamev([blocker, 'quotes.json']),
        logger: quietLogger,
    });

    const status = manager.load();
    assert(status.loaded);
    assert(!status.ok, 'creation failure should be reported');
    assertEqual(status.usingBundledFallback, true);
    assertEqual(manager.collections.length, 2);
    manager.destroy();
});

test('inspectFile validates without side effects', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    const goodPath = GLib.build_filenamev([dir, 'good.json']);
    writeFile(goodPath, JSON.stringify(validDocument()));

    const good = manager.inspectFile(goodPath);
    assert(good.ok);
    assertEqual(good.collections.length, 2);
    assert(!Gio.File.new_for_path(manager.quotesPath).query_exists(null),
        'inspect must not create the user file');

    const badPath = GLib.build_filenamev([dir, 'bad.json']);
    writeFile(badPath, 'not json');
    const bad = manager.inspectFile(badPath);
    assert(!bad.ok);
    assert(bad.errors.length > 0);
    manager.destroy();
});

test('import validates and backs up the previous file', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();

    const source = GLib.build_filenamev([dir, 'import.json']);
    writeFile(source, JSON.stringify({
        version: 1,
        collections: [{id: 'imported', quotes: [{text: 'new data'}]}],
    }));

    const result = manager.importFromFile(source);
    assert(result.ok, 'import should succeed');
    assert(result.backupPath, 'a backup path should be returned');
    assert(Gio.File.new_for_path(result.backupPath).query_exists(null),
        'backup file should exist');
    assertEqual(getBackupPath(manager.quotesPath), result.backupPath);

    const backup = JSON.parse(readFile(result.backupPath));
    assertEqual(backup.collections[0].id, 'alpha',
        'backup holds the previous content');

    const current = JSON.parse(readFile(manager.quotesPath));
    assertEqual(current.collections[0].id, 'imported');
    assertEqual(manager.collections[0].id, 'imported');
    manager.destroy();
});

test('import rejects invalid source and leaves the user file alone', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();

    const source = GLib.build_filenamev([dir, 'bad-import.json']);
    writeFile(source, JSON.stringify({
        version: 1,
        collections: [{id: 'broken', quotes: [{text: ''}]}],
    }));

    const before = readFile(manager.quotesPath);
    const result = manager.importFromFile(source);
    assert(!result.ok);
    assert(result.errors.length > 0);
    assertEqual(readFile(manager.quotesPath), before,
        'user file must be untouched');
    manager.destroy();
});

test('export writes the current file', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();

    const target = GLib.build_filenamev([dir, 'exported.json']);
    const result = manager.exportToFile(target);
    assert(result.ok);
    assertEqual(readFile(target), readFile(manager.quotesPath));
    manager.destroy();
});

test('export refuses to invent data when nothing is loaded', () => {
    const dir = makeTempDir();
    const manager = new QuoteManager({
        defaultFilePath: null,
        quotesPath: GLib.build_filenamev([dir, 'missing', 'quotes.json']),
        logger: quietLogger,
    });
    manager.load();
    const result = manager.exportToFile(GLib.build_filenamev([dir, 'out.json']));
    assert(!result.ok);
    assert(result.errors.length > 0);
    manager.destroy();
});

test('file monitor reloads after the file changes', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();
    assertEqual(manager.collections[0].id, 'alpha');

    let callbackStatus = null;
    const loop = GLib.MainLoop.new(null, false);
    manager.startMonitoring(status => {
        callbackStatus = status;
        loop.quit();
    });
    assert(manager.isMonitoring, 'monitor should start');

    writeFile(manager.quotesPath, JSON.stringify({
        version: 1,
        collections: [{id: 'watched', quotes: [{text: 'reloaded'}]}],
    }));

    const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 4000, () => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    loop.run();
    if (loop.is_running())
        loop.quit();
    GLib.source_remove(timeoutId);

    manager.stopMonitoring();
    assert(callbackStatus !== null, 'monitor callback should fire');
    assertEqual(callbackStatus.ok, true);
    assertEqual(manager.collections[0].id, 'watched');
    assert(!manager.isMonitoring);
    manager.destroy();
});

test('destroy stops monitoring and clears data', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();
    manager.startMonitoring(() => {});
    manager.destroy();
    assert(!manager.isMonitoring);
    assertEqual(manager.collections, []);
});

test('stopMonitoring is safe to call repeatedly', () => {
    const dir = makeTempDir();
    const manager = makeManager(dir);
    manager.load();
    manager.stopMonitoring();
    manager.startMonitoring(() => {});
    manager.stopMonitoring();
    manager.stopMonitoring();
    assert(!manager.isMonitoring);
    manager.destroy();
});

exit();
