// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Preferences entry point. Runs in a separate process from GNOME Shell and
// uses GTK4/libadwaita only.

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {QuoteManager} from './quote-manager.js';
import {QuotePanelPreferencesView} from './prefs-window.js';

export default class QuotePanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const manager = new QuoteManager({
            defaultFilePath: this.dir
                .get_child('data')
                .get_child('default-quotes.json')
                .get_path(),
        });
        manager.load();

        const view = new QuotePanelPreferencesView({
            window,
            settings,
            manager,
        });

        // Keep the controller alive for as long as the window exists. The view
        // disconnects its signals and monitoring from the window destroy
        // handler.
        window.quotePanelPreferencesView = view;
    }
}
