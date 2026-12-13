// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// GNOME Shell extension lifecycle and panel integration.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {QuotePanelIndicator} from './panel-indicator.js';
import {QuoteManager} from './quote-manager.js';
import {
    QuoteRotator,
    RotationMode,
    normalizeInterval,
    normalizeMode,
    secondsUntilNextLocalMidnight,
} from './rotation-engine.js';
import {formatIssue} from './json-validator.js';

const PANEL_PLACEMENT = {
    'left-start': {box: 'left', anchor: 'start'},
    'left-center': {box: 'left', anchor: 'center'},
    'left-end': {box: 'left', anchor: 'end'},
    'center-left': {box: 'center', anchor: 'start'},
    'center-center': {box: 'center', anchor: 'center'},
    'center-right': {box: 'center', anchor: 'end'},
    'right-start': {box: 'right', anchor: 'start'},
    'right-center': {box: 'right', anchor: 'center'},
    'right-end': {box: 'right', anchor: 'end'},
    // Preserve the placement used by releases with three position choices.
    left: {box: 'left', anchor: 'end'},
    center: {box: 'center', anchor: 'start'},
    right: {box: 'right', anchor: 'start'},
};

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 24;

function normalizeFontSize(value) {
    if (!Number.isFinite(value))
        return 11;
    return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.trunc(value)));
}

export default class QuotePanelExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._manager = new QuoteManager({
            defaultFilePath: this.dir
                .get_child('data')
                .get_child('default-quotes.json')
                .get_path(),
        });
        this._manager.load();

        this._rotator = new QuoteRotator({
            mode: normalizeMode(this._settings.get_string('rotation-mode')),
        });

        this._indicator = null;
        this._indicatorPosition = null;
        this._rotationTimerId = 0;
        this._settingsChangedId = 0;
        this._applying = false;
        this._lastLoggedError = null;

        this._settingsChangedId = this._settings.connect('changed',
            () => this._onSettingsChanged());

        this._manager.startMonitoring(() => {
            if (!this._settings)
                return;
            this._applyAll();
        });

        this._applyAll();
    }

    disable() {
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        this._clearTimer();

        this._manager?.stopMonitoring();
        this._manager?.destroy();
        this._manager = null;

        this._destroyIndicator();

        this._rotator = null;
        this._settings = null;
        this._indicatorPosition = null;
        this._applying = false;
        this._lastLoggedError = null;
    }

    _onSettingsChanged() {
        if (!this._settings || this._applying)
            return;
        this._applyAll();
    }

    _applyAll() {
        if (!this._settings || !this._manager || !this._rotator || this._applying)
            return;

        this._applying = true;
        try {
            const position = this._settings.get_string('position');
            if (!this._indicator || this._indicatorPosition !== position)
                this._createIndicator(position);

            this._rotator.setMode(
                normalizeMode(this._settings.get_string('rotation-mode')));

            let activeId = this._settings.get_string('active-collection');
            let collection = this._manager.getActiveCollection(activeId);
            if (collection && collection.id !== activeId) {
                activeId = collection.id;
                this._settings.set_string('active-collection', activeId);
            }

            this._rotator.setQuotes(collection?.quotes ?? []);

            this._indicator.setCollections(
                this._manager.collections, collection?.id ?? '');
            this._indicator.setAppearance({
                fontSize: normalizeFontSize(this._settings.get_int('font-size')),
                showAuthor: this._settings.get_boolean('show-author'),
                adaptiveWidth: this._settings.get_boolean('adaptive-width'),
                hoverPreview: this._settings.get_boolean('hover-preview'),
            });
            this._indicator.setEnabled(this._settings.get_boolean('enabled'));
            this._indicator.setStatus(this._getStatusMessage());
            this._refreshQuote();
            this._reportStatus();
            this._startTimer();
        } finally {
            this._applying = false;
        }
    }

    _createIndicator(position) {
        this._destroyIndicator();

        const indicator = new QuotePanelIndicator({
            callbacks: {
                onNext: () => this._nextQuote(),
                onReload: () => this._reloadFromDisk(),
                onPreferences: () => this.openPreferences(),
                onCollectionSelected: id => {
                    this._settings?.set_string('active-collection', id);
                },
                onToggleEnabled: () => {
                    if (!this._settings)
                        return;
                    this._settings.set_boolean(
                        'enabled',
                        !this._settings.get_boolean('enabled'));
                },
            },
        });

        const placement = PANEL_PLACEMENT[position] ?? PANEL_PLACEMENT.right;
        Main.panel.addToStatusArea(this.uuid, indicator, 0, placement.box);

        // Insert among the section's existing items instead of always using
        // the section's first slot. This gives nine useful, stable positions.
        const parent = indicator.container.get_parent();
        if (parent) {
            const siblingCount = parent.get_n_children() - 1;
            const index = placement.anchor === 'start'
                ? 0
                : placement.anchor === 'center'
                    ? Math.ceil(siblingCount / 2)
                    : siblingCount;
            parent.set_child_at_index(indicator.container, index);
        }

        this._indicator = indicator;
        this._indicatorPosition = position;
    }

    _destroyIndicator() {
        if (!this._indicator)
            return;
        this._indicator.destroy();
        this._indicator = null;
    }

    _nextQuote() {
        if (!this._rotator || !this._indicator || this._rotator.length === 0)
            return;
        this._rotator.next({manual: true});
        this._refreshQuote();
        this._startTimer();
    }

    _reloadFromDisk() {
        if (!this._manager)
            return;
        this._manager.load();
        this._applyAll();
    }

    _refreshQuote() {
        if (!this._indicator || !this._rotator)
            return;
        this._indicator.setQuote(this._rotator.current);
    }

    _getStatusMessage() {
        const status = this._manager?.getStatus();
        if (!status?.loaded || status.ok)
            return '';

        const firstError = status.errors[0];
        const detail = firstError ? formatIssue(firstError) : 'Unknown error';
        return `Quote data needs attention: ${detail}`;
    }

    _reportStatus() {
        const status = this._manager?.getStatus();
        if (!status || status.ok) {
            this._lastLoggedError = null;
            return;
        }

        const firstError = status.errors[0];
        const message = firstError
            ? formatIssue(firstError)
            : 'Unknown quote data error';
        if (message !== this._lastLoggedError) {
            console.warn(`[Quote Panel] ${message}`);
            this._lastLoggedError = message;
        }
    }

    _startTimer() {
        this._clearTimer();

        if (!this._settings || !this._rotator)
            return;
        if (!this._settings.get_boolean('enabled'))
            return;
        if (!this._settings.get_boolean('auto-rotate'))
            return;
        if (this._rotator.length < 2)
            return;

        const mode = normalizeMode(this._settings.get_string('rotation-mode'));

        if (mode === RotationMode.DAILY) {
            const seconds = secondsUntilNextLocalMidnight();
            this._rotationTimerId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                seconds,
                () => {
                    this._rotationTimerId = 0;
                    if (!this._settings || !this._rotator)
                        return GLib.SOURCE_REMOVE;
                    this._rotator.next({manual: false});
                    this._refreshQuote();
                    this._startTimer();
                    return GLib.SOURCE_REMOVE;
                });
            return;
        }

        const seconds = normalizeInterval(
            this._settings.get_int('rotation-interval'));
        this._rotationTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            seconds,
            () => {
                if (!this._settings || !this._rotator)
                    return GLib.SOURCE_REMOVE;
                this._rotator.next({manual: false});
                this._refreshQuote();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _clearTimer() {
        if (!this._rotationTimerId)
            return;
        GLib.source_remove(this._rotationTimerId);
        this._rotationTimerId = 0;
    }
}
