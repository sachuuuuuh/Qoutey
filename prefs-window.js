// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Preferences UI for Quote Panel. This module uses GTK4/libadwaita only and
// must never import St, Shell, Clutter or Meta: it runs in a separate process
// from the shell.
//
// `QuotePanelPreferencesView` populates an existing Adw.PreferencesWindow. When
// no window is supplied it creates and owns its own window, which keeps the
// module easy to exercise in isolation.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {formatFullQuote, formatQuote} from './quote-format.js';
import {formatIssue, formatIssues} from './json-validator.js';
import {
    QuoteRotator,
    RotationMode,
    ROTATION_INTERVALS,
    normalizeInterval,
    normalizeMode,
} from './rotation-engine.js';

const POSITION_LABELS = [
    'Left — before Activities',
    'Left — after Activities',
    'Left — end of section',
    'Center — left',
    'Center — middle',
    'Center — right',
    'Right — start of section',
    'Right — middle',
    'Right — end of section',
];
const POSITION_VALUES = [
    'left-start', 'left-center', 'left-end',
    'center-left', 'center-center', 'center-right',
    'right-start', 'right-center', 'right-end',
];
const LEGACY_POSITION_MAP = {
    left: 'left-end',
    center: 'center-left',
    right: 'right-start',
};

const MODE_LABELS = ['Random', 'Sequential', 'Daily'];
const MODE_VALUES = [RotationMode.RANDOM, RotationMode.SEQUENTIAL, RotationMode.DAILY];

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 24;

function intervalLabel(seconds) {
    if (seconds % 3600 === 0)
        return `${seconds / 3600} hour${seconds === 3600 ? '' : 's'}`;
    if (seconds % 60 === 0) {
        const minutes = seconds / 60;
        return `${minutes} minute${minutes === 1 ? '' : 's'}`;
    }
    return `${seconds} seconds`;
}

function makeJsonFileFilter() {
    const filter = new Gtk.FileFilter();
    filter.set_name('JSON files');
    filter.add_pattern('*.json');
    filter.add_mime_type('application/json');
    return filter;
}

function makeFileFilters() {
    const store = Gio.ListStore.new(Gtk.FileFilter.$gtype);
    store.append(makeJsonFileFilter());
    return store;
}

function errorIsCancellation(error) {
    return error?.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
        error?.matches?.(Gtk.DialogError, Gtk.DialogError.CANCELLED) ||
        error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

function normalizeFontSize(value) {
    if (!Number.isFinite(value))
        return 11;
    return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.trunc(value)));
}

/**
 * Build the interval choices for the combo row, adding the stored value when
 * it is not one of the standard choices.
 *
 * @param {number} current
 * @returns {{labels: string[], values: number[], selected: number}}
 */
function intervalChoices(current) {
    const values = [...ROTATION_INTERVALS];
    const stored = normalizeInterval(current);
    if (!values.includes(stored))
        values.push(stored);
    values.sort((a, b) => a - b);
    const labels = values.map(intervalLabel);
    return {labels, values, selected: values.indexOf(stored)};
}

export const QuotePanelPreferencesView = GObject.registerClass(
class QuotePanelPreferencesView extends GObject.Object {
    _init({window = null, settings, manager, windowTitle = 'Quote Panel Preferences'} = {}) {
        super._init();

        this._window = window ?? new Adw.PreferencesWindow();
        this._ownsWindow = window === null;
        this._settings = settings;
        this._manager = manager;
        this._destroyed = false;
        this._updating = false;
        this._settingsChangedId = 0;
        this._windowSignalIds = [];
        this._issueRows = [];
        this._collectionRows = [];
        this._intervalValues = [];
        this._cssProvider = null;
        this._rotator = new QuoteRotator({
            mode: normalizeMode(settings.get_string('rotation-mode')),
        });

        if (this._ownsWindow) {
            this._window.set_title(windowTitle);
            this._window.set_default_size(720, 760);
            this._window.set_search_enabled(true);
        }
        this._window.add_css_class('quote-panel-prefs');

        this._installCss();

        this._buildGeneralPage();
        this._buildAppearancePage();
        this._buildDataPage();
        this._buildPreviewPage();

        this._settingsChangedId = this._settings.connect('changed',
            () => this._onSettingsChanged());

        this._manager.startMonitoring(() => {
            if (this._destroyed)
                return;
            this._refreshAll();
        });

        this._windowSignalIds.push(
            this._window.connect('close-request', () => {
                this._shutdown();
                return false;
            }),
            this._window.connect('destroy', () => this._shutdown()));

        this._refreshAll();
    }

    /** The Adw.PreferencesWindow this view populates. */
    get window() {
        return this._window;
    }

    _installCss() {
        const cssPath = GLib.build_filenamev([
            GLib.path_get_dirname(
                Gio.File.new_for_uri(import.meta.url).get_path()),
            'prefs.css',
        ]);
        const provider = new Gtk.CssProvider();
        try {
            provider.load_from_path(cssPath);
            const display = Gdk.Display.get_default();
            if (!display)
                return;
            Gtk.StyleContext.add_provider_for_display(
                display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
            this._cssProvider = provider;
            this._cssDisplay = display;
        } catch (error) {
            console.warn(`[Quote Panel] Could not load ${cssPath}: ${error.message}`);
        }
    }

    _shutdown() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._settingsChangedId && this._settings)
            this._settings.disconnect(this._settingsChangedId);
        this._settingsChangedId = 0;

        for (const id of this._windowSignalIds)
            this._window.disconnect(id);
        this._windowSignalIds = [];

        if (this._cssProvider && this._cssDisplay) {
            Gtk.StyleContext.remove_provider_for_display(
                this._cssDisplay, this._cssProvider);
            this._cssProvider = null;
            this._cssDisplay = null;
        }

        this._manager?.stopMonitoring();
        this._rotator = null;
        this._settings = null;
        this._manager = null;
        this._issueRows = [];
        this._collectionRows = [];
    }

    // ── General ────────────────────────────────────────────────────────────

    _buildGeneralPage() {
        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        this._window.add(page);

        const displayGroup = new Adw.PreferencesGroup({
            title: 'Display',
            description: 'Control whether the quote appears in the top panel.',
        });
        page.add(displayGroup);

        this._enabledRow = new Adw.SwitchRow({
            title: 'Show quote in the panel',
            subtitle: 'When hidden, a small icon stays in the panel so you can turn it back on.',
        });
        this._enabledRow.connect('notify::active', () => {
            if (this._updating)
                return;
            this._settings?.set_boolean('enabled', this._enabledRow.active);
        });
        displayGroup.add(this._enabledRow);

        this._collectionRow = new Adw.ComboRow({
            title: 'Active collection',
            subtitle: 'Quotes are shown from this collection.',
        });
        this._collectionRow.connect('notify::selected', () => {
            if (this._updating || !this._settings || !this._manager)
                return;
            const collection = this._manager.collections[this._collectionRow.selected];
            if (collection)
                this._settings.set_string('active-collection', collection.id);
        });
        displayGroup.add(this._collectionRow);

        const rotationGroup = new Adw.PreferencesGroup({
            title: 'Rotation',
            description: 'Choose how and when the quote changes.',
        });
        page.add(rotationGroup);

        this._modeRow = new Adw.ComboRow({
            title: 'Rotation mode',
            subtitle: 'Random avoids repeating the previous quote.',
            model: Gtk.StringList.new(MODE_LABELS),
        });
        this._modeRow.connect('notify::selected', () => {
            if (this._updating)
                return;
            const mode = MODE_VALUES[this._modeRow.selected] ?? RotationMode.RANDOM;
            this._settings?.set_string('rotation-mode', mode);
        });
        rotationGroup.add(this._modeRow);

        this._intervalRow = new Adw.ComboRow({
            title: 'Change every',
            subtitle: 'Interval for random and sequential modes.',
        });
        this._intervalRow.connect('notify::selected', () => {
            if (this._updating)
                return;
            const seconds = this._intervalValues[this._intervalRow.selected];
            if (seconds !== undefined)
                this._settings?.set_int('rotation-interval', seconds);
            this._updateIntervalSensitivity();
        });
        rotationGroup.add(this._intervalRow);

        this._dailyHintRow = new Adw.ActionRow({
            title: 'Daily rotation',
            subtitle: 'In daily mode the quote changes at local midnight, regardless of the interval.',
        });
        this._dailyHintRow.add_css_class('property');
        rotationGroup.add(this._dailyHintRow);
    }

    // ── Appearance ─────────────────────────────────────────────────────────

    _buildAppearancePage() {
        const page = new Adw.PreferencesPage({
            title: 'Appearance',
            icon_name: 'applications-graphics-symbolic',
        });
        this._window.add(page);

        const panelGroup = new Adw.PreferencesGroup({
            title: 'Panel',
            description: 'Where the quote sits and how it looks.',
        });
        page.add(panelGroup);

        this._positionRow = new Adw.ComboRow({
            title: 'Position',
            subtitle: 'Panel section and order among that section’s items.',
            model: Gtk.StringList.new(POSITION_LABELS),
        });
        this._positionRow.connect('notify::selected', () => {
            if (this._updating)
                return;
            const position = POSITION_VALUES[this._positionRow.selected] ?? 'right';
            this._settings?.set_string('position', position);
        });
        panelGroup.add(this._positionRow);

        this._fontRow = new Adw.SpinRow({
            title: 'Font size',
            subtitle: 'Size of the quote in the top panel, in points.',
            adjustment: new Gtk.Adjustment({
                lower: MIN_FONT_SIZE,
                upper: MAX_FONT_SIZE,
                step_increment: 1,
                page_increment: 2,
                value: 11,
            }),
            digits: 0,
        });
        this._fontRow.connect('notify::value', () => {
            if (this._updating)
                return;
            this._settings?.set_int(
                'font-size', normalizeFontSize(this._fontRow.value));
        });
        panelGroup.add(this._fontRow);

        this._authorRow = new Adw.SwitchRow({
            title: 'Show authors',
            subtitle: 'Append the author to quotes that have one.',
        });
        this._authorRow.connect('notify::active', () => {
            if (this._updating)
                return;
            this._settings?.set_boolean('show-author', this._authorRow.active);
        });
        panelGroup.add(this._authorRow);

        const rotationGroup = new Adw.PreferencesGroup({
            title: 'Rotation',
            description: 'Keep the display still or let it change on its own.',
        });
        page.add(rotationGroup);

        this._autoRotateRow = new Adw.SwitchRow({
            title: 'Automatically change quotes',
            subtitle: 'Turn off to change quotes only from the menu.',
        });
        this._autoRotateRow.connect('notify::active', () => {
            if (this._updating)
                return;
            this._settings?.set_boolean('auto-rotate', this._autoRotateRow.active);
            this._updateIntervalSensitivity();
        });
        rotationGroup.add(this._autoRotateRow);

        const noteGroup = new Adw.PreferencesGroup({
            title: 'Long quotes',
            description: 'Quotes that do not fit are shortened with an ellipsis. ' +
                'The menu always shows the full text.',
        });
        page.add(noteGroup);

        this._adaptiveRow = new Adw.SwitchRow({
            title: 'Use free panel space',
            subtitle: 'Let long quotes grow into unused space instead of stopping at 420 px.',
        });
        this._adaptiveRow.connect('notify::active', () => {
            if (this._updating)
                return;
            this._settings?.set_boolean('adaptive-width', this._adaptiveRow.active);
        });
        noteGroup.add(this._adaptiveRow);

        this._hoverRow = new Adw.SwitchRow({
            title: 'Show the full quote on hover',
            subtitle: 'A card appears only when the panel text is actually shortened.',
        });
        this._hoverRow.connect('notify::active', () => {
            if (this._updating)
                return;
            this._settings?.set_boolean('hover-preview', this._hoverRow.active);
        });
        noteGroup.add(this._hoverRow);
    }

    // ── Quote data ─────────────────────────────────────────────────────────

    _buildDataPage() {
        const page = new Adw.PreferencesPage({
            title: 'Quotes',
            icon_name: 'document-open-symbolic',
        });
        this._window.add(page);

        const fileGroup = new Adw.PreferencesGroup({
            title: 'Quote file',
            description: 'Quotes are stored as JSON in your configuration folder.',
        });
        page.add(fileGroup);

        this._fileRow = new Adw.ActionRow({
            title: 'Data file',
            subtitle: this._manager?.quotesPath ?? '',
        });
        this._fileRow.set_subtitle_selectable(true);
        this._fileRow.add_css_class('property');

        const reloadButton = new Gtk.Button({
            icon_name: 'view-refresh-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Reload from disk',
            css_classes: ['flat'],
        });
        reloadButton.connect('clicked', () => this._reloadQuotes());
        this._fileRow.add_suffix(reloadButton);

        const folderButton = new Gtk.Button({
            icon_name: 'folder-open-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Open the configuration folder',
            css_classes: ['flat'],
        });
        folderButton.connect('clicked', () => this._openDataFolder());
        this._fileRow.add_suffix(folderButton);

        fileGroup.add(this._fileRow);

        const actionsGroup = new Adw.PreferencesGroup({
            title: 'Manage collections',
            description: 'Imports are validated before anything is replaced. ' +
                'A backup named quotes.json.bak is kept automatically.',
        });
        page.add(actionsGroup);

        const actionRow = new Adw.ActionRow({
            title: 'Import, export or reload',
            subtitle: 'Importing replaces the quote file; collections are not merged.',
        });

        const importButton = new Gtk.Button({
            label: 'Import…',
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Import collections from a JSON file',
        });
        importButton.connect('clicked', () => this._importQuotes());
        actionRow.add_suffix(importButton);

        const exportButton = new Gtk.Button({
            label: 'Export…',
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Save a copy of the current quote file',
            css_classes: ['flat'],
        });
        exportButton.connect('clicked', () => this._exportQuotes());
        actionRow.add_suffix(exportButton);

        const reloadTextButton = new Gtk.Button({
            label: 'Reload',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        reloadTextButton.connect('clicked', () => this._reloadQuotes());
        actionRow.add_suffix(reloadTextButton);

        actionsGroup.add(actionRow);

        this._statusRow = new Adw.ActionRow({
            title: 'Status',
            subtitle: 'Not loaded yet.',
        });
        this._statusRow.set_subtitle_selectable(true);
        actionsGroup.add(this._statusRow);

        this._issuesExpander = new Adw.ExpanderRow({
            title: 'Validation details',
            subtitle: 'No issues reported.',
        });
        actionsGroup.add(this._issuesExpander);

        const collectionsGroup = new Adw.PreferencesGroup({
            title: 'Collections',
            description: 'Collections found in the current quote file.',
        });
        page.add(collectionsGroup);
        this._collectionsGroup = collectionsGroup;

        const helpGroup = new Adw.PreferencesGroup({
            title: 'Format',
            description: 'The file is a JSON object with a "collections" array. ' +
                'Each collection needs a unique "id" and a "quotes" array; ' +
                'each quote needs a non-empty "text" and may have an "author". ' +
                'See docs/JSON_FORMAT.md in the extension folder for details.',
        });
        page.add(helpGroup);
    }

    // ── Preview ────────────────────────────────────────────────────────────

    _buildPreviewPage() {
        const page = new Adw.PreferencesPage({
            title: 'Preview',
            icon_name: 'video-display-symbolic',
        });
        this._window.add(page);

        const previewGroup = new Adw.PreferencesGroup({
            title: 'Panel preview',
            description: 'Approximation of the top panel appearance. ' +
                'Changes are applied immediately.',
        });
        page.add(previewGroup);

        const bar = new Gtk.CenterBox({
            css_classes: ['quote-panel-preview-bar'],
            margin_top: 6,
            margin_bottom: 6,
            margin_start: 6,
            margin_end: 6,
        });

        const activities = new Gtk.Label({
            label: 'Activities',
            css_classes: ['quote-panel-preview-muted'],
            margin_start: 6,
            margin_end: 6,
        });
        bar.set_start_widget(activities);

        this._previewPanelLabel = new Gtk.Label({
            label: '',
            ellipsize: Pango.EllipsizeMode.END,
            single_line_mode: true,
            max_width_chars: 48,
            css_classes: ['quote-panel-preview-quote'],
            hexpand: true,
        });
        bar.set_center_widget(this._previewPanelLabel);

        const clock = new Gtk.Label({
            label: '12:00',
            css_classes: ['quote-panel-preview-muted'],
            margin_start: 6,
            margin_end: 6,
        });
        bar.set_end_widget(clock);

        previewGroup.add(bar);

        this._previewCard = new Adw.ActionRow({
            title: 'Full quote',
            subtitle: '',
        });
        this._previewCard.set_subtitle_selectable(true);
        this._previewCard.add_css_class('property');
        previewGroup.add(this._previewCard);

        const controls = new Adw.ActionRow({
            title: 'Try rotation',
            subtitle: 'Preview the next quote without changing the panel.',
        });
        const nextButton = new Gtk.Button({
            label: 'Next quote',
            valign: Gtk.Align.CENTER,
        });
        nextButton.connect('clicked', () => {
            this._rotator?.next({manual: true});
            this._refreshPreview();
        });
        controls.add_suffix(nextButton);
        previewGroup.add(controls);

        const infoGroup = new Adw.PreferencesGroup({
            title: 'About',
            description: 'Quote Panel keeps everything local. ' +
                'No network requests are made and no data leaves your computer.',
        });
        page.add(infoGroup);
    }

    // ── Synchronisation ────────────────────────────────────────────────────

    _onSettingsChanged() {
        if (this._destroyed || this._updating)
            return;
        this._syncFromSettings();
        this._refreshPreview();
        this._updateIntervalSensitivity();
    }

    _syncFromSettings() {
        if (!this._settings || !this._manager)
            return;

        this._updating = true;
        try {
            this._enabledRow.active = this._settings.get_boolean('enabled');

            const collections = this._manager.collections;
            const activeId = this._settings.get_string('active-collection');
            const activeIndex = Math.max(0, collections.findIndex(
                collection => collection.id === activeId));
            this._collectionRow.model = Gtk.StringList.new(
                collections.length > 0
                    ? collections.map(collection => collection.name)
                    : ['No collections']);
            this._collectionRow.sensitive = collections.length > 0;
            this._collectionRow.selected = activeIndex;

            const mode = normalizeMode(this._settings.get_string('rotation-mode'));
            this._modeRow.selected = Math.max(0, MODE_VALUES.indexOf(mode));

            const interval = intervalChoices(
                this._settings.get_int('rotation-interval'));
            this._intervalValues = interval.values;
            this._intervalRow.model = Gtk.StringList.new(interval.labels);
            this._intervalRow.selected = interval.selected;

            this._autoRotateRow.active =
                this._settings.get_boolean('auto-rotate');

            const storedPosition = this._settings.get_string('position');
            const position = LEGACY_POSITION_MAP[storedPosition] ?? storedPosition;
            this._positionRow.selected = Math.max(
                0, POSITION_VALUES.indexOf(position));

            this._fontRow.value = normalizeFontSize(
                this._settings.get_int('font-size'));
            this._authorRow.active = this._settings.get_boolean('show-author');
            this._adaptiveRow.active =
                this._settings.get_boolean('adaptive-width');
            this._hoverRow.active = this._settings.get_boolean('hover-preview');
        } finally {
            this._updating = false;
        }
    }

    _refreshAll() {
        if (this._destroyed)
            return;
        this._syncFromSettings();
        this._refreshCollectionsList();
        this._refreshStatus();
        this._refreshPreview();
        this._updateIntervalSensitivity();
    }

    _updateIntervalSensitivity() {
        if (this._destroyed || !this._settings)
            return;
        const mode = normalizeMode(this._settings.get_string('rotation-mode'));
        const auto = this._settings.get_boolean('auto-rotate');
        const daily = mode === RotationMode.DAILY;
        this._intervalRow.sensitive = auto && !daily;
        this._dailyHintRow.visible = daily;
    }

    _refreshCollectionsList() {
        for (const row of this._collectionRows)
            this._collectionsGroup.remove(row);
        this._collectionRows = [];

        const collections = this._manager?.collections ?? [];
        if (collections.length === 0) {
            const row = new Adw.ActionRow({
                title: 'No collections found',
                subtitle: 'Import a JSON file or edit the data file, then reload.',
            });
            this._collectionsGroup.add(row);
            this._collectionRows.push(row);
            return;
        }

        for (const collection of collections) {
            const row = new Adw.ActionRow({
                title: collection.name,
                subtitle: collection.description ||
                    `${collection.quotes.length} ` +
                    `quote${collection.quotes.length === 1 ? '' : 's'}` +
                    ` · id: ${collection.id}`,
            });
            const count = new Gtk.Label({
                label: String(collection.quotes.length),
                valign: Gtk.Align.CENTER,
                css_classes: ['dim-label', 'numeric'],
                tooltip_text: 'Number of quotes',
            });
            row.add_suffix(count);
            this._collectionsGroup.add(row);
            this._collectionRows.push(row);
        }
    }

    _refreshStatus() {
        const status = this._manager?.getStatus();
        if (!status?.loaded) {
            this._statusRow.subtitle = 'Quote data has not been loaded.';
            this._statusRow.remove_css_class('error');
            this._setIssues([], []);
            return;
        }

        const errors = status.errors ?? [];
        const warnings = status.warnings ?? [];
        const collectionCount = this._manager.collections.length;
        const quoteCount = this._manager.getQuoteCount();

        if (status.ok) {
            this._statusRow.title = 'All good';
            this._statusRow.subtitle =
                `${collectionCount} collection${collectionCount === 1 ? '' : 's'}, ` +
                `${quoteCount} quote${quoteCount === 1 ? '' : 's'}.` +
                (status.created ? ' The data file was created from the defaults.' : '');
            this._statusRow.remove_css_class('error');
        } else {
            this._statusRow.title = 'Needs attention';
            const first = errors[0] ? formatIssue(errors[0]) : 'Unknown problem.';
            this._statusRow.subtitle = first;
            this._statusRow.add_css_class('error');
        }

        this._setIssues(errors, warnings);
    }

    _setIssues(errors, warnings) {
        for (const row of this._issueRows)
            this._issuesExpander.remove(row);
        this._issueRows = [];

        const total = errors.length + warnings.length;
        this._issuesExpander.subtitle = total === 0
            ? 'No issues reported.'
            : `${errors.length} error${errors.length === 1 ? '' : 's'}, ` +
              `${warnings.length} warning${warnings.length === 1 ? '' : 's'}`;
        this._issuesExpander.expanded = errors.length > 0;

        for (const [kind, issues] of [['Error', errors], ['Warning', warnings]]) {
            for (const issue of issues.slice(0, 20)) {
                const row = new Adw.ActionRow({
                    title: issue.path ? issue.path : kind,
                    subtitle: issue.message,
                });
                row.set_subtitle_selectable(true);
                if (kind === 'Error')
                    row.add_css_class('error');
                this._issuesExpander.add_row(row);
                this._issueRows.push(row);
            }
        }
    }

    _refreshPreview() {
        if (this._destroyed || !this._settings || !this._manager || !this._rotator)
            return;

        const activeId = this._settings.get_string('active-collection');
        const collection = this._manager.getActiveCollection(activeId);
        const mode = normalizeMode(this._settings.get_string('rotation-mode'));
        const showAuthor = this._settings.get_boolean('show-author');

        this._rotator.setMode(mode);
        this._rotator.setQuotes(collection?.quotes ?? []);

        const quote = this._rotator.current;
        if (!quote) {
            this._previewPanelLabel.label = collection
                ? 'No quotes in this collection'
                : 'No quotes available';
            this._previewCard.subtitle =
                'Add quotes to the data file, then reload.';
            return;
        }

        this._previewPanelLabel.label = formatQuote(quote, {showAuthor});
        this._previewCard.subtitle = formatFullQuote(quote);
    }

    // ── Actions ────────────────────────────────────────────────────────────

    _reloadQuotes() {
        if (!this._manager)
            return;
        this._manager.load();
        this._refreshAll();
        this._toast('Quote data reloaded.');
    }

    _openDataFolder() {
        if (!this._manager)
            return;
        const folder = GLib.path_get_dirname(this._manager.quotesPath);
        try {
            Gio.AppInfo.launch_default_for_uri(
                Gio.File.new_for_path(folder).get_uri(), null);
        } catch (error) {
            this._toast(`Could not open the folder: ${error.message}`);
        }
    }

    _importQuotes() {
        if (!this._manager)
            return;

        const dialog = new Gtk.FileDialog({
            title: 'Import quote collections',
            modal: true,
        });
        dialog.set_filters(makeFileFilters());
        dialog.set_default_filter(makeJsonFileFilter());

        dialog.open(this._window, null, (source, result) => {
            if (this._destroyed)
                return;
            let file;
            try {
                file = source.open_finish(result);
            } catch (error) {
                if (!errorIsCancellation(error))
                    this._toast(`Could not open the file: ${error.message}`);
                return;
            }
            this._confirmImport(file.get_path());
        });
    }

    _confirmImport(path) {
        const inspection = this._manager.inspectFile(path);
        if (!inspection.ok) {
            this._showErrorDialog(
                'This file cannot be imported',
                formatIssues(inspection.errors, 12) ||
                    'The file is not valid quote data.');
            return;
        }

        const quoteCount = inspection.collections.reduce(
            (total, collection) => total + collection.quotes.length, 0);
        const dialog = new Adw.AlertDialog({
            heading: 'Replace your quote file?',
            body: `The file contains ${inspection.collections.length} ` +
                `collection${inspection.collections.length === 1 ? '' : 's'} ` +
                `and ${quoteCount} quote${quoteCount === 1 ? '' : 's'}.\n\n` +
                'Your current file will be backed up as quotes.json.bak before it is replaced.',
        });
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('import', 'Import');
        dialog.set_response_appearance('import', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');

        dialog.choose(this._window, null, (alert, result) => {
            if (this._destroyed)
                return;
            let response;
            try {
                response = alert.choose_finish(result);
            } catch {
                return;
            }
            if (response !== 'import')
                return;

            const importResult = this._manager.importFromFile(path);
            if (!importResult.ok) {
                this._showErrorDialog(
                    'Import failed',
                    formatIssues(importResult.errors, 12));
                return;
            }
            this._refreshAll();
            this._toast(importResult.backupPath
                ? 'Quote file imported. Previous file backed up.'
                : 'Quote file imported.');
        });
    }

    _exportQuotes() {
        if (!this._manager)
            return;

        const dialog = new Gtk.FileDialog({
            title: 'Export quote collections',
            modal: true,
        });
        dialog.set_initial_name('quotes.json');
        dialog.set_filters(makeFileFilters());
        dialog.set_default_filter(makeJsonFileFilter());

        dialog.save(this._window, null, (target, result) => {
            if (this._destroyed)
                return;
            let file;
            try {
                file = target.save_finish(result);
            } catch (error) {
                if (!errorIsCancellation(error))
                    this._toast(`Could not save the file: ${error.message}`);
                return;
            }

            const exportResult = this._manager.exportToFile(file.get_path());
            if (!exportResult.ok) {
                this._showErrorDialog(
                    'Export failed',
                    formatIssues(exportResult.errors, 12));
                return;
            }
            this._toast(`Exported to ${file.get_basename()}.`);
        });
    }

    _showErrorDialog(heading, body) {
        const dialog = new Adw.AlertDialog({heading, body});
        dialog.add_response('close', 'Close');
        dialog.set_default_response('close');
        dialog.set_close_response('close');
        dialog.present(this._window);
    }

    _toast(message) {
        if (this._destroyed)
            return;
        this._window.add_toast(new Adw.Toast({
            title: message,
            timeout: 3,
        }));
    }
});
