// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// GNOME Shell panel indicator. All St/Clutter/PanelMenu usage lives here.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {formatFullQuote, formatQuote} from './quote-format.js';

const FIXED_LABEL_WIDTH = 420;
const MIN_LABEL_WIDTH = 160;
const MAX_ADAPTIVE_LABEL_WIDTH = 760;
const MAX_MENU_QUOTE_WIDTH = 380;
const PANEL_GUTTER = 64;
const HOVER_DELAY_MS = 250;

/**
 * Panel button that displays a quote and owns the small control menu.
 */
export const QuotePanelIndicator = GObject.registerClass(
class QuotePanelIndicator extends PanelMenu.Button {
    _init(params = {}) {
        super._init(0.0, 'Quote Panel', false);

        this._callbacks = params.callbacks ?? {};
        this._collections = [];
        this._currentQuote = null;
        this._activeCollectionId = '';
        this._fontSize = 11;
        this._showAuthor = true;
        this._adaptiveWidth = true;
        this._hoverPreview = true;
        this._enabled = true;
        this._statusText = '';
        this._maxLabelWidth = FIXED_LABEL_WIDTH;
        this._labelStyle = '';
        this._hoverTimeoutId = 0;
        this._widthUpdateId = 0;
        this._destroyed = false;
        this._panelSignalIds = [];

        this.add_style_class_name('quote-panel-button');

        const box = new St.BoxLayout({
            style_class: 'quote-panel-box',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(box);

        this._label = new St.Label({
            style_class: 'quote-panel-label',
            text: '',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._label.clutter_text.line_wrap = false;
        this._label.clutter_text.single_line_mode = true;
        box.add_child(this._label);

        this._icon = new St.Icon({
            icon_name: 'dialog-information-symbolic',
            style_class: 'system-status-icon quote-panel-disabled-icon',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        box.add_child(this._icon);

        this._buildMenu();
        this._buildHoverCard();
        this._applyLabelStyle();

        this.track_hover = true;
        this.connect('notify::hover', () => this._onHoverChanged());
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._hideHoverCard();
        });

        // Long quotes may use the panel's free space, so re-measure whenever
        // the panel or one of its sections changes size.
        for (const actor of [
            Main.panel,
            Main.panel._leftBox,
            Main.panel._centerBox,
            Main.panel._rightBox,
        ]) {
            this._panelSignalIds.push({
                actor,
                id: actor.connect('notify::width',
                    () => this._scheduleWidthUpdate()),
            });
        }

        this.connect('destroy', () => {
            this._destroyed = true;
            this._clearHoverTimer();
            if (this._widthUpdateId) {
                GLib.source_remove(this._widthUpdateId);
                this._widthUpdateId = 0;
            }
            for (const signal of this._panelSignalIds)
                signal.actor.disconnect(signal.id);
            this._panelSignalIds = [];
            this._hoverCard?.destroy();
            this._hoverCard = null;
            this._callbacks = {};
            this._currentQuote = null;
            this._collections = [];
        });
    }

    setCallbacks(callbacks) {
        this._callbacks = callbacks ?? {};
    }

    /**
     * @param {{text: string, author?: string}|null} quote
     */
    setQuote(quote) {
        this._currentQuote = quote ?? null;
        this._hideHoverCard();
        this._updateLabel();
        this._updateHeader();
        this._updateTooltip();
    }

    /**
     * @param {{fontSize: number, showAuthor: boolean,
     *          adaptiveWidth?: boolean, hoverPreview?: boolean}} appearance
     */
    setAppearance({fontSize, showAuthor, adaptiveWidth, hoverPreview}) {
        this._fontSize = fontSize;
        this._showAuthor = showAuthor;
        this._adaptiveWidth = adaptiveWidth ?? true;
        this._hoverPreview = hoverPreview ?? true;
        if (!this._hoverPreview)
            this._hideHoverCard();
        this._applyLabelStyle();
        this._updateLabel();
        this._updateTooltip();
    }

    /**
     * @param {Array<object>} collections
     * @param {string} activeCollectionId
     */
    setCollections(collections, activeCollectionId) {
        this._collections = collections ?? [];
        this._activeCollectionId = activeCollectionId ?? '';
        this._rebuildCollectionMenu();
    }

    /**
     * @param {boolean} enabled
     */
    setEnabled(enabled) {
        this._enabled = Boolean(enabled);
        this._label.visible = this._enabled;
        this._icon.visible = !this._enabled;
        this._toggleItem.label.text = this._enabled
            ? 'Hide quote panel'
            : 'Show quote panel';
        if (!this._enabled)
            this._hideHoverCard();
        this._updateTooltip();
    }

    /**
     * @param {string} text
     */
    setStatus(text) {
        this._statusText = text ?? '';
        this._statusItem.visible = Boolean(this._statusText);
        this._statusItem.label.text = this._statusText;
        this._updateHeader();
        this._updateTooltip();
    }

    _applyLabelStyle() {
        this._scheduleWidthUpdate();
        const style = `font-size: ${this._fontSize}pt; ` +
            `max-width: ${this._maxLabelWidth}px;`;
        if (style === this._labelStyle)
            return;
        this._labelStyle = style;
        this._label.set_style(style);
    }

    _scheduleWidthUpdate() {
        if (this._destroyed || this._widthUpdateId)
            return;
        this._widthUpdateId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._widthUpdateId = 0;
            this._updateMaxWidth();
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateMaxWidth() {
        if (this._destroyed || !this.container.get_parent())
            return;

        let width = FIXED_LABEL_WIDTH;
        if (this._adaptiveWidth) {
            const panelWidth = Main.panel.get_width();
            const parent = this.container.get_parent();
            let occupied = 0;
            for (const box of [
                Main.panel._leftBox,
                Main.panel._centerBox,
                Main.panel._rightBox,
            ]) {
                const boxWidth = box === parent
                    ? Math.max(0, box.get_width() - this.container.get_width())
                    : box.get_width();
                occupied += boxWidth;
            }
            width = Math.min(
                MAX_ADAPTIVE_LABEL_WIDTH,
                panelWidth * 0.55,
                panelWidth - occupied - PANEL_GUTTER);
        }

        width = Math.round(Math.max(MIN_LABEL_WIDTH, width));
        if (width === this._maxLabelWidth)
            return;
        this._maxLabelWidth = width;
        this._labelStyle = '';
        this._applyLabelStyle();
    }

    _buildHoverCard() {
        this._hoverCard = new St.BoxLayout({
            style_class: 'quote-panel-hover-card',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: false,
            visible: false,
            opacity: 0,
        });

        this._hoverQuote = new St.Label({
            style_class: 'quote-panel-hover-quote',
            text: '',
        });
        this._hoverQuote.clutter_text.line_wrap = true;
        this._hoverQuote.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._hoverQuote.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._hoverQuote.set_style('max-width: 440px;');
        this._hoverCard.add_child(this._hoverQuote);

        this._hoverAuthor = new St.Label({
            style_class: 'quote-panel-hover-author',
            text: '',
            visible: false,
        });
        this._hoverCard.add_child(this._hoverAuthor);

        Main.uiGroup.add_child(this._hoverCard);
    }

    _onHoverChanged() {
        if (!this.hover) {
            this._hideHoverCard();
            return;
        }
        if (!this._hoverPreview || !this._enabled || !this._currentQuote)
            return;
        if (this._hoverTimeoutId)
            return;

        this._hoverTimeoutId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, HOVER_DELAY_MS, () => {
                this._hoverTimeoutId = 0;
                if (this.hover)
                    this._showHoverCard();
                return GLib.SOURCE_REMOVE;
            });
    }

    _clearHoverTimer() {
        if (!this._hoverTimeoutId)
            return;
        GLib.source_remove(this._hoverTimeoutId);
        this._hoverTimeoutId = 0;
    }

    /** True when the panel label currently shows an ellipsis. */
    _isLabelTruncated() {
        // St's max-width also clamps the preferred width, so compare the
        // laid-out line with the allocation instead of preferred sizes.
        const layout = this._label.clutter_text.get_layout();
        if (!layout)
            return false;
        let widest = 0;
        for (let i = 0; i < layout.get_line_count(); i++)
            widest = Math.max(widest, layout.get_line(i).get_pixel_extents()[1].width);
        return widest > this._label.get_width() + 1;
    }

    _showHoverCard() {
        if (this._destroyed || !this._hoverCard || !this._enabled ||
            !this._hoverPreview || !this._currentQuote ||
            !this._isLabelTruncated())
            return;

        const text = typeof this._currentQuote.text === 'string'
            ? this._currentQuote.text.trim()
            : '';
        const author = typeof this._currentQuote.author === 'string'
            ? this._currentQuote.author.trim()
            : '';
        if (!text)
            return;

        this._hoverQuote.text = text;
        this._hoverAuthor.text = author;
        this._hoverAuthor.visible = Boolean(author);

        const card = this._hoverCard;
        card.remove_all_transitions();
        card.visible = true;
        card.opacity = 0;

        const [cardWidth] = card.get_preferred_width(-1);
        const [labelX, labelY] = this._label.get_transformed_position();
        const labelWidth = this._label.get_width();
        const monitor = Main.layoutManager.findMonitorForActor(this) ??
            Main.layoutManager.monitors[Main.layoutManager.primaryIndex];
        const workArea = monitor
            ? Main.layoutManager.getWorkAreaForMonitor(monitor.index)
            : null;

        let x = Math.round(labelX + labelWidth / 2 - cardWidth / 2);
        if (workArea) {
            const margin = 12;
            x = Math.min(
                Math.max(x, workArea.x + margin),
                workArea.x + workArea.width - cardWidth - margin);
        }

        card.set_position(
            x, Math.round(labelY + this._label.get_height() + 8));
        card.ease({
            opacity: 255,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _hideHoverCard() {
        this._clearHoverTimer();
        const card = this._hoverCard;
        if (!card || !card.visible)
            return;
        card.remove_all_transitions();
        card.ease({
            opacity: 0,
            duration: 100,
            onComplete: () => {
                if (this._hoverCard === card)
                    card.hide();
            },
        });
    }

    _updateLabel() {
        if (!this._currentQuote) {
            this._label.text = 'No quotes';
            this._label.add_style_class_name('quote-panel-empty');
            return;
        }

        this._label.remove_style_class_name('quote-panel-empty');
        this._label.text = formatQuote(this._currentQuote, {
            showAuthor: this._showAuthor,
        });
    }

    _updateHeader() {
        if (this._currentQuote) {
            this._headerItem.label.text = formatFullQuote(this._currentQuote);
            this._nextItem.sensitive = true;
        } else {
            this._headerItem.label.text = this._statusText || 'No quotes available';
            this._nextItem.sensitive = false;
        }
    }

    _updateTooltip() {
        let text;
        if (!this._enabled)
            text = 'Quote Panel is hidden. Click to open the menu.';
        else if (this._currentQuote)
            text = formatFullQuote(this._currentQuote);
        else
            text = this._statusText ||
                'No quotes are available. Open Preferences to add some.';

        // The hover card replaces the native tooltip for quotes so a long
        // quote never shows two competing popups.
        const nativeTooltip = this._hoverPreview && this._currentQuote
            ? ''
            : text;
        this.tooltip_text = nativeTooltip;
        this.accessible_name = this._enabled ? text : 'Quote Panel (hidden)';
        this._label.tooltip_text = nativeTooltip;
        this._label.accessible_name = text;
    }

    _buildMenu() {
        this.menu.removeAll();

        this._headerItem = new PopupMenu.PopupMenuItem('', {
            reactive: false,
            can_focus: false,
        });
        this._headerItem.add_style_class_name('quote-panel-menu-quote');
        this._headerItem.label.add_style_class_name('quote-panel-menu-quote-label');
        this._headerItem.label.clutter_text.line_wrap = true;
        this._headerItem.label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._headerItem.label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._headerItem.label.set_style(`max-width: ${MAX_MENU_QUOTE_WIDTH}px;`);
        this.menu.addMenuItem(this._headerItem);

        this._statusItem = new PopupMenu.PopupMenuItem('', {
            reactive: false,
            can_focus: false,
        });
        this._statusItem.add_style_class_name('quote-panel-menu-status');
        this._statusItem.visible = false;
        this.menu.addMenuItem(this._statusItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._nextItem = this.menu.addAction(
            'Next quote', () => this._callbacks.onNext?.());

        this._collectionItem = new PopupMenu.PopupSubMenuMenuItem(
            'Collection: none', false);
        this.menu.addMenuItem(this._collectionItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this.menu.addAction('Reload quotes',
            () => this._callbacks.onReload?.());
        this.menu.addAction('Preferences',
            () => this._callbacks.onPreferences?.());
        this._toggleItem = this.menu.addAction('Hide quote panel',
            () => this._callbacks.onToggleEnabled?.());

        this._rebuildCollectionMenu();
    }

    _rebuildCollectionMenu() {
        if (!this._collectionItem)
            return;

        this._collectionItem.menu.removeAll();

        if (this._collections.length === 0) {
            this._collectionItem.menu.addMenuItem(new PopupMenu.PopupMenuItem(
                'No collections available', {
                    reactive: false,
                    can_focus: false,
                }));
            this._collectionItem.label.text = 'Collection: none';
            return;
        }

        for (const collection of this._collections) {
            const item = this._collectionItem.menu.addAction(
                collection.name,
                () => this._callbacks.onCollectionSelected?.(collection.id));
            item.setOrnament(
                collection.id === this._activeCollectionId
                    ? PopupMenu.Ornament.DOT
                    : PopupMenu.Ornament.NONE);
        }

        const active = this._collections.find(
            collection => collection.id === this._activeCollectionId);
        this._collectionItem.label.text = active
            ? `Collection: ${active.name}`
            : 'Collection: none';
    }
});
