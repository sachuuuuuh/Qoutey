// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for the GSettings schema. Requires GSETTINGS_SCHEMA_DIR to point
// at a compiled copy of the schema (handled by tests/run-tests.sh).

import Gio from 'gi://Gio';

import {suite, test, assert, assertEqual, exit} from './test-helpers.js';

const SCHEMA_ID = 'org.gnome.shell.extensions.quote-panel';

suite('gsettings');

test('schema is available', () => {
    const source = Gio.SettingsSchemaSource.get_default();
    const schema = source.lookup(SCHEMA_ID, true);
    assert(schema !== null, `${SCHEMA_ID} not found; set GSETTINGS_SCHEMA_DIR`);
});

test('defaults match the documentation', () => {
    const settings = new Gio.Settings({schema_id: SCHEMA_ID});
    assertEqual(settings.get_boolean('enabled'), true);
    assertEqual(settings.get_string('active-collection'), 'inspiration');
    assertEqual(settings.get_string('rotation-mode'), 'random');
    assertEqual(settings.get_int('rotation-interval'), 300);
    assertEqual(settings.get_boolean('auto-rotate'), true);
    assertEqual(settings.get_string('position'), 'right');
    assertEqual(settings.get_boolean('adaptive-width'), true);
    assertEqual(settings.get_boolean('hover-preview'), true);
    assertEqual(settings.get_int('font-size'), 11);
    assertEqual(settings.get_boolean('show-author'), true);
});

test('values persist in the current process', () => {
    const settings = new Gio.Settings({schema_id: SCHEMA_ID});
    const original = settings.get_string('rotation-mode');

    settings.set_string('rotation-mode', 'daily');
    Gio.Settings.sync();
    assertEqual(settings.get_string('rotation-mode'), 'daily');

    const reread = new Gio.Settings({schema_id: SCHEMA_ID});
    assertEqual(reread.get_string('rotation-mode'), 'daily');

    settings.set_string('rotation-mode', original);
    Gio.Settings.sync();
});

test('the schema enumerates valid rotation modes and positions', () => {
    const schema = Gio.SettingsSchemaSource.get_default()
        .lookup(SCHEMA_ID, true);
    const modeKey = schema.get_key('rotation-mode');
    const positionKey = schema.get_key('position');

    const modes = modeKey.get_range().recursiveUnpack()[1];
    const positions = positionKey.get_range().recursiveUnpack()[1];

    assertEqual([...modes].sort(), ['daily', 'random', 'sequential']);
    assertEqual([...positions].sort(), [
        'center', 'center-center', 'center-left', 'center-right',
        'left', 'left-center', 'left-end', 'left-start',
        'right', 'right-center', 'right-end', 'right-start',
    ]);
});

test('interval and font size have sane bounds', () => {
    const schema = Gio.SettingsSchemaSource.get_default()
        .lookup(SCHEMA_ID, true);

    const intervalRange = schema.get_key('rotation-interval').get_range().recursiveUnpack();
    const fontRange = schema.get_key('font-size').get_range().recursiveUnpack();

    assertEqual(intervalRange, ['range', [30, 3600]]);
    assertEqual(fontRange, ['range', [8, 24]]);
});

exit();
