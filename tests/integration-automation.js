// SPDX-License-Identifier: GPL-2.0-or-later
//
// Runs inside a nested headless GNOME Shell started by
// tests/run-integration.sh and validates the real extension lifecycle.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const METRICS = {};

const UUID = 'quote-panel@sachu.github.io';
let passed = 0;
let failed = 0;

function check(condition, message) {
    if (condition) {
        passed++;
        print(`TEST PASS ${message}`);
    } else {
        failed++;
        print(`TEST FAIL ${message}`);
    }
}

function describeValue(value) {
    try {
        if (value === null)
            return 'null';
        if (value === undefined)
            return 'undefined';
        if (typeof value === 'object')
            return value.constructor?.name ?? 'object';
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function checkEqual(actual, expected, message) {
    check(actual === expected,
        `${message} (expected ${describeValue(expected)}, got ${describeValue(actual)})`);
}

const sleep = ms => new Promise(resolve =>
    GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));

async function waitFor(predicate, {timeout = 5000, interval = 100} = {}) {
    const deadline = GLib.get_monotonic_time() + timeout * 1000;
    while (GLib.get_monotonic_time() < deadline) {
        try {
            const value = predicate();
            if (value)
                return value;
        } catch {
            // The extension may be between disable and enable; retry.
        }
        await sleep(interval);
    }
    return null;
}

function quotesPath() {
    return GLib.build_filenamev([
        GLib.get_user_config_dir(), 'quote-panel', 'quotes.json',
    ]);
}

function writeQuotes(value) {
    const path = quotesPath();
    const file = Gio.File.new_for_path(path);
    const parent = file.get_parent();
    if (parent && !parent.query_exists(null))
        parent.make_directory_with_parents(null);
    const text = typeof value === 'string'
        ? value
        : `${JSON.stringify(value, null, 2)}\n`;
    file.replace_contents(
        new TextEncoder().encode(text), null, false,
        Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

function statusArea() {
    return Main.panel.statusArea[UUID] ?? null;
}

function extensionState() {
    return Main.extensionManager.lookup(UUID)?.stateObj ?? null;
}

function labelOf(indicator) {
    return indicator?._label?.text ?? '';
}

function document(collections) {
    return {version: 1, collections};
}

export async function run() {
    print(`TEST INFO config=${GLib.get_user_config_dir()}`);
    print(`TEST INFO data=${GLib.get_user_data_dir()}`);

    const state = await waitFor(
        () => Main.extensionManager.lookup(UUID)?.stateObj ?? null);
    check(state !== null, 'extension state object created');
    if (!state)
        throw new Error('extension did not load');

    const indicator = await waitFor(() => {
        const candidate = statusArea();
        return candidate && labelOf(candidate) ? candidate : null;
    });
    check(indicator !== null, 'indicator created and labelled');
    if (!indicator)
        throw new Error('indicator did not appear');

    const settings = state.getSettings();
    check(settings !== null, 'settings object available');

    // Defaults and initial panel placement.
    checkEqual(settings.get_string('position'), 'right', 'default position is right');
    checkEqual(indicator.container.get_parent(), Main.panel._rightBox,
        'indicator lives in the right box');
    check(labelOf(indicator).length > 0, 'panel label has text');
    check((indicator.accessible_name ?? '').length > 0,
        'accessible name is populated');
    checkEqual(indicator.tooltip_text ?? '', '',
        'native tooltip steps aside for the hover card');

    // The menu exposes the documented actions.
    check(indicator._nextItem !== undefined, 'menu has a Next quote item');
    check(indicator._collectionItem !== undefined, 'menu has a collection submenu');
    check(indicator._toggleItem !== undefined, 'menu has a show/hide item');
    check(indicator._collectionItem.menu.numMenuItems >= 4,
        'collection submenu lists the bundled collections');

    // Active collection changes. Sequential mode makes the expected quote
    // deterministic: the first entry of the collection.
    settings.set_string('rotation-mode', 'sequential');
    settings.set_string('active-collection', 'focus');
    let current = await waitFor(() => {
        const text = labelOf(statusArea());
        return text.includes('anything') ? text : null;
    });
    check(current !== null, 'active collection switch updates the label');
    check(labelOf(statusArea()).includes('—'), 'author is shown by default');

    // Author visibility.
    settings.set_boolean('show-author', false);
    current = await waitFor(() => {
        const text = labelOf(statusArea());
        return text.length > 0 && !text.includes('—') ? text : null;
    });
    check(current !== null, 'show-author=false removes the author');
    settings.set_boolean('show-author', true);
    await waitFor(() => labelOf(statusArea()).includes('—'));

    // Font size.
    settings.set_int('font-size', 16);
    current = await waitFor(() => {
        const style = statusArea()?._label?.get_style() ?? '';
        return style.includes('16pt') ? style : null;
    });
    check(current !== null, 'font size is applied to the label');
    settings.set_int('font-size', 11);
    await waitFor(() => (statusArea()?._label?.get_style() ?? '').includes('11pt'));

    // Panel positions: section plus order within that section.
    settings.set_string('position', 'left-start');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._leftBox
            ? ind : null;
    });
    check(current !== null, 'left-start uses the left box');
    checkEqual(Main.panel._leftBox.get_first_child(), current?.container,
        'left-start is the first left item');

    settings.set_string('position', 'left-center');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._leftBox &&
            Main.panel._leftBox.get_children().indexOf(ind.container) === 1
            ? ind : null;
    });
    check(current !== null, 'left-center sits after Activities');

    settings.set_string('position', 'left-end');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._leftBox
            ? ind : null;
    });
    checkEqual(Main.panel._leftBox.get_last_child(), current?.container,
        'left-end is the last left item');

    settings.set_string('position', 'center-left');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._centerBox
            ? ind : null;
    });
    check(current !== null, 'center-left uses the center box');

    settings.set_string('position', 'center-right');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._centerBox
            ? ind : null;
    });
    checkEqual(Main.panel._centerBox.get_last_child(), current?.container,
        'center-right is the last center item');

    settings.set_string('position', 'right-end');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._rightBox
            ? ind : null;
    });
    checkEqual(Main.panel._rightBox.get_last_child(), current?.container,
        'right-end is the last right item');
    checkEqual(statusArea(), current, 'status area holds the recreated indicator');

    settings.set_string('position', 'right');
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind.container.get_parent() === Main.panel._rightBox
            ? ind : null;
    });
    check(current !== null, 'legacy right restores the right box');

    // Rotation and the manual next action.
    settings.set_string('rotation-mode', 'sequential');
    settings.set_string('active-collection', 'inspiration');
    settings.set_boolean('auto-rotate', true);
    settings.set_int('rotation-interval', 30);
    await sleep(300);

    const indicatorNow = statusArea();
    const before = labelOf(indicatorNow);
    indicatorNow._nextItem.activate(null);
    current = await waitFor(() => {
        const text = labelOf(statusArea());
        return text && text !== before ? text : null;
    });
    check(current !== null, 'Next quote menu item advances the quote');

    // Long quotes are truncated in the panel but complete in the tooltip.
    const longText = 'This is a deliberately long quote that should never ' +
        'stretch the top panel across the entire screen. '.repeat(6);
    writeQuotes(document([{
        id: 'long',
        name: 'Long',
        quotes: [{text: longText, author: 'Tester'}],
    }]));
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind._label.text.includes('deliberately long') ? ind : null;
    }, {timeout: 6000});
    check(current !== null, 'long quote is displayed');
    check(current?._label.get_width() <= 760,
        `adaptive label stays within its cap (${current?._label.get_width()}px)`);
    check(current?._label.get_width() > 430,
        `adaptive label uses free panel space (${current?._label.get_width()}px)`);
    checkEqual(current?._label.clutter_text.ellipsize, Pango.EllipsizeMode.END,
        'panel label uses end ellipsis');
    check((current?.accessible_name ?? '').includes('stretch the top panel'),
        'accessible name keeps the full long quote');
    check((current?._headerItem?.label?.text ?? '').includes('stretch the top panel'),
        'menu header keeps the full long quote');
    checkEqual(current?._isLabelTruncated(), true,
        'panel label reports that it is shortened');

    // The hover card only appears for shortened text and carries the full
    // quote with its author.
    current?._showHoverCard();
    checkEqual(current?._hoverCard?.visible, true, 'hover card opens');
    check((current?._hoverQuote?.text ?? '').includes('stretch the top panel'),
        'hover card keeps the full long quote');
    checkEqual(current?._hoverAuthor?.text, 'Tester',
        'hover card shows the author');
    current?._hoverCard.set_position(0, 0);
    await sleep(50);
    current?._hideHoverCard();
    await sleep(250);
    checkEqual(current?._hoverCard?.visible, false, 'hover card closes');

    // Turning adaptive width off restores the fixed, conservative width.
    settings.set_boolean('adaptive-width', false);
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind._label.get_width() <= 430 ? ind : null;
    }, {timeout: 4000});
    check(current !== null, 'fixed width mode caps the label at 420px');
    settings.set_boolean('adaptive-width', true);

    // Hidden state keeps the menu reachable.
    settings.set_boolean('enabled', false);
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && ind._icon.visible && !ind._label.visible ? ind : null;
    });
    check(current !== null, 'disabled display hides the label and shows the icon');
    checkEqual(current?._toggleItem?.label.text, 'Show quote panel',
        'menu offers to show the panel again');
    settings.set_boolean('enabled', true);
    await waitFor(() => statusArea()?._label.visible === true);

    // Live reload from the user's file.
    writeQuotes(document([{
        id: 'watched',
        name: 'Watched',
        quotes: [{text: 'Reloaded from disk', author: 'Test'}],
    }]));
    current = await waitFor(() => {
        const text = labelOf(statusArea());
        return text.includes('Reloaded from disk') ? text : null;
    }, {timeout: 6000});
    check(current !== null, 'file monitor reloads the panel after a save');
    checkEqual(settings.get_string('active-collection'), 'watched',
        'missing active collection falls back to the first one');

    // Empty collection.
    writeQuotes(document([{id: 'empty', name: 'Empty', quotes: []}]));
    current = await waitFor(() => {
        const text = labelOf(statusArea());
        return text === 'No quotes' ? text : null;
    }, {timeout: 6000});
    check(current !== null, 'empty collection shows a clear empty state');
    checkEqual(statusArea()?._nextItem?.sensitive, false,
        'Next quote is insensitive with no quotes');

    // Malformed JSON keeps the last good data.
    writeQuotes(document([{
        id: 'stable',
        name: 'Stable',
        quotes: [{text: 'Stable quote', author: 'Test'}],
    }]));
    await waitFor(() => labelOf(statusArea()).includes('Stable quote'),
        {timeout: 6000});
    writeQuotes('{ this is not json');
    await sleep(1200);
    check(labelOf(statusArea()).includes('Stable quote'),
        'malformed JSON keeps the previous quote visible');
    check(statusArea()?._statusItem?.visible === true,
        'malformed JSON shows a status message in the menu');
    writeQuotes(document([{
        id: 'stable',
        name: 'Stable',
        quotes: [{text: 'Stable quote', author: 'Test'}],
    }]));
    await sleep(900);

    // Timer lifecycle. Rotation needs at least two quotes.
    writeQuotes(document([{
        id: 'timed',
        name: 'Timed',
        quotes: [{text: 'Timed one'}, {text: 'Timed two'}],
    }]));
    await waitFor(() => labelOf(statusArea()).includes('Timed'),
        {timeout: 6000});
    settings.set_string('rotation-mode', 'daily');
    settings.set_boolean('enabled', true);
    current = await waitFor(() => state._rotationTimerId > 0 ? state : null);
    check(current !== null, 'daily mode schedules the midnight timer');
    settings.set_string('rotation-mode', 'sequential');
    settings.set_int('rotation-interval', 30);
    current = await waitFor(() => state._rotationTimerId > 0 ? state : null);
    check(current !== null, 'sequential mode schedules the interval timer');

    // Disable must clean everything up.
    const disabledState = extensionState();
    disabledState.disable();
    await sleep(400);
    checkEqual(statusArea(), null, 'disable removes the panel indicator');
    checkEqual(disabledState._rotationTimerId, 0, 'disable removes the rotation timer');
    checkEqual(disabledState._manager, null, 'disable releases the quote manager');
    checkEqual(disabledState._indicator, null, 'disable releases the indicator');
    checkEqual(disabledState._settings, null, 'disable releases settings');

    // Re-enable must create exactly one indicator.
    await disabledState.enable();
    current = await waitFor(() => {
        const ind = statusArea();
        return ind && labelOf(ind) ? ind : null;
    });
    check(current !== null, 're-enable restores the indicator');
    const instances = Main.panel._rightBox.get_children()
        .filter(child => child === current?.container).length;
    checkEqual(instances, 1, 'exactly one indicator exists after re-enable');
    check((current?.accessible_name ?? '').length > 0,
        're-enabled indicator has accessible text');

    // Final disable, as a user would leave it.
    extensionState()?.disable();
    await sleep(200);

    print(`TEST RESULT ${passed} passed, ${failed} failed`);
    if (failed > 0)
        throw new Error(`${failed} integration check(s) failed`);
}
