// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Loading, validation, importing, exporting and file monitoring for quote
// collections. This module is toolkit-independent so it can run in the shell
// process, the preferences process and the test suite.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {validateQuoteDocument} from './json-validator.js';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MONITOR_DEBOUNCE_MS = 300;

const DEFAULT_CONFIG_DIRECTORY = 'quote-panel';
const QUOTES_FILENAME = 'quotes.json';

/**
 * @returns {string} ~/.config/quote-panel
 */
export function getUserQuoteDirectory() {
    return GLib.build_filenamev([
        GLib.get_user_config_dir(),
        DEFAULT_CONFIG_DIRECTORY,
    ]);
}

/**
 * @returns {string} ~/.config/quote-panel/quotes.json
 */
export function getUserQuotesPath() {
    return GLib.build_filenamev([getUserQuoteDirectory(), QUOTES_FILENAME]);
}

/**
 * @param {string} quotesPath
 * @returns {string} path of the backup created by an import
 */
export function getBackupPath(quotesPath = getUserQuotesPath()) {
    return `${quotesPath}.bak`;
}

function makeIssue(message) {
    return {path: '', message};
}

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Manage the user's quote file and expose its collections.
 */
export class QuoteManager {
    constructor({
        defaultFilePath = null,
        quotesPath = getUserQuotesPath(),
        logger = console,
    } = {}) {
        this._defaultFilePath = defaultFilePath;
        this._quotesPath = quotesPath;
        this._logger = logger;
        this._collections = [];
        this._status = {
            ok: false,
            loaded: false,
            source: quotesPath,
            errors: [],
            warnings: [],
        };
        this._monitor = null;
        this._monitorId = 0;
        this._debounceId = 0;
        this._monitorCallback = null;
        this._monitoring = false;
    }

    get quotesPath() {
        return this._quotesPath;
    }

    get defaultFilePath() {
        return this._defaultFilePath;
    }

    get collections() {
        return this._collections;
    }

    get isMonitoring() {
        return this._monitoring;
    }

    getStatus() {
        return this._status;
    }

    /**
     * @param {string} id
     * @returns {object|null}
     */
    getCollection(id) {
        return this._collections.find(collection => collection.id === id) ?? null;
    }

    /**
     * Return the requested collection, falling back to the first available one.
     *
     * @param {string} id
     * @returns {object|null}
     */
    getActiveCollection(id) {
        return this.getCollection(id) ?? this._collections[0] ?? null;
    }

    /**
     * @returns {number}
     */
    getQuoteCount() {
        return this._collections.reduce(
            (total, collection) => total + collection.quotes.length, 0);
    }

    /**
     * Load the user's quote file. The user file is created from the bundled
     * defaults only when it does not exist. On a parse error the last
     * successfully loaded collections are kept, so a temporary editing mistake
     * does not blank the panel.
     *
     * @returns {object} status
     */
    load() {
        const ensureResult = this._ensureUserFile();

        if (!ensureResult.ok && !this._fileExists(this._quotesPath) &&
            this._defaultFilePath) {
            const fallback = this._readQuoteFile(this._defaultFilePath, true);
            if (fallback.validation?.collections.length) {
                this._collections = fallback.validation.collections;
                this._status = {
                    ok: false,
                    loaded: true,
                    source: this._defaultFilePath,
                    usingBundledFallback: true,
                    errors: [
                        makeIssue(ensureResult.error ?? 'Could not prepare the quote file.'),
                        ...fallback.errors,
                    ],
                    warnings: fallback.warnings,
                };
                return this._status;
            }
        }

        const result = this._readQuoteFile(this._quotesPath);
        const errors = [...result.errors];
        if (!ensureResult.ok && ensureResult.error)
            errors.unshift(makeIssue(ensureResult.error));

        if (result.validation) {
            if (result.validation.ok || result.validation.collections.length > 0)
                this._collections = result.validation.collections;
        }

        this._status = {
            ok: (result.validation?.ok ?? result.ok) && ensureResult.ok,
            loaded: true,
            source: this._quotesPath,
            created: ensureResult.created === true,
            errors,
            warnings: result.warnings,
        };
        return this._status;
    }

    /**
     * Inspect a JSON file without modifying anything.
     *
     * @param {string} sourcePath
     * @returns {object}
     */
    inspectFile(sourcePath) {
        const result = this._readQuoteFile(sourcePath);
        return {
            ok: result.ok && (result.validation?.ok ?? false),
            collections: result.validation?.collections ?? [],
            errors: result.errors,
            warnings: result.warnings,
        };
    }

    /**
     * Replace the user quote file with a validated source file.
     *
     * A backup of the previous user file is written as quotes.json.bak before
     * the new content is installed.
     *
     * @param {string} sourcePath
     * @returns {object}
     */
    importFromFile(sourcePath) {
        const result = this._readQuoteFile(sourcePath);

        if (!result.ok || !(result.validation?.ok ?? false)) {
            return {
                ok: false,
                errors: result.errors,
                warnings: result.warnings,
            };
        }

        let backupPath = null;
        try {
            backupPath = this._writeTextFile(this._quotesPath, result.raw, {
                createBackup: true,
            });
        } catch (error) {
            return {
                ok: false,
                errors: [makeIssue(`Could not write the quote file: ${errorMessage(error)}`)],
                warnings: result.warnings,
            };
        }

        this.load();
        return {
            ok: true,
            backupPath,
            status: this._status,
            warnings: result.warnings,
        };
    }

    /**
     * Export the current quote file, or the last valid in-memory collections
     * when the file itself cannot be read.
     *
     * @param {string} targetPath
     * @returns {object}
     */
    exportToFile(targetPath) {
        const target = Gio.File.new_for_path(targetPath);
        const source = Gio.File.new_for_path(this._quotesPath);

        if (target.equal(source))
            return {ok: true, sameFile: true, targetPath};

        let text = null;
        const result = this._readQuoteFile(this._quotesPath);
        if (result.ok && result.raw)
            text = result.raw;

        if (text === null) {
            if (this._collections.length === 0) {
                return {
                    ok: false,
                    errors: [makeIssue('There is no valid quote data to export.')],
                };
            }
            text = `${JSON.stringify({
                version: 1,
                collections: this._collections,
            }, null, 2)}\n`;
        }

        try {
            this._writeTextFile(targetPath, text);
        } catch (error) {
            return {
                ok: false,
                errors: [makeIssue(`Could not export the quote file: ${errorMessage(error)}`)],
            };
        }

        return {ok: true, targetPath};
    }

    /**
     * Watch the quote directory for changes. The callback runs after a short
     * debounce and after the manager has reloaded its data.
     *
     * @param {(status: object) => void} callback
     */
    startMonitoring(callback) {
        if (this._monitoring)
            return;

        const directoryPath = GLib.path_get_dirname(this._quotesPath);
        const directory = Gio.File.new_for_path(directoryPath);

        try {
            if (!directory.query_exists(null))
                directory.make_directory_with_parents(null);
        } catch (error) {
            this._logger.warn(`[Quote Panel] Cannot watch ${directoryPath}: ${errorMessage(error)}`);
            return;
        }

        try {
            this._monitor = directory.monitor_directory(
                Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._monitor.set_rate_limit(MONITOR_DEBOUNCE_MS);
            this._monitorCallback = callback;
            this._monitorId = this._monitor.connect('changed',
                (monitor, file, otherFile, _eventType) => {
                    const basename = GLib.path_get_basename(this._quotesPath);
                    const matches = file?.get_basename() === basename ||
                        otherFile?.get_basename() === basename;
                    if (!matches)
                        return;

                    if (this._debounceId) {
                        GLib.source_remove(this._debounceId);
                        this._debounceId = 0;
                    }

                    this._debounceId = GLib.timeout_add(
                        GLib.PRIORITY_DEFAULT,
                        MONITOR_DEBOUNCE_MS,
                        () => {
                            this._debounceId = 0;
                            if (!this._monitoring || !this._monitorCallback)
                                return GLib.SOURCE_REMOVE;
                            this.load();
                            this._monitorCallback?.(this._status);
                            return GLib.SOURCE_REMOVE;
                        });
                });
            this._monitoring = true;
        } catch (error) {
            this._logger.warn(`[Quote Panel] Cannot monitor quote data: ${errorMessage(error)}`);
            this._monitor = null;
            this._monitorId = 0;
        }
    }

    /**
     * Stop the directory monitor and cancel any pending debounced reload.
     */
    stopMonitoring() {
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }

        if (this._monitor) {
            if (this._monitorId)
                this._monitor.disconnect(this._monitorId);
            this._monitor.cancel();
            this._monitor = null;
        }

        this._monitorId = 0;
        this._monitorCallback = null;
        this._monitoring = false;
    }

    /**
     * Release all resources held by the manager.
     */
    destroy() {
        this.stopMonitoring();
        this._collections = [];
        this._status = {
            ok: false,
            loaded: false,
            source: this._quotesPath,
            errors: [],
            warnings: [],
        };
    }

    _fileExists(path) {
        try {
            return Gio.File.new_for_path(path).query_exists(null);
        } catch {
            return false;
        }
    }

    _ensureUserFile() {
        if (this._fileExists(this._quotesPath))
            return {ok: true, created: false};

        const parent = Gio.File.new_for_path(this._quotesPath).get_parent();
        if (parent) {
            try {
                if (!parent.query_exists(null))
                    parent.make_directory_with_parents(null);
            } catch (error) {
                if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) {
                    return {
                        ok: false,
                        created: false,
                        error: `Could not create ${parent.get_path()}: ${errorMessage(error)}`,
                    };
                }
            }
        }

        if (!this._defaultFilePath) {
            return {
                ok: false,
                created: false,
                error: 'No bundled default quote file is available.',
            };
        }

        const defaultResult = this._readQuoteFile(this._defaultFilePath, true);
        if (!defaultResult.ok || !defaultResult.raw) {
            return {
                ok: false,
                created: false,
                error: `The bundled default quote file is not usable: ` +
                    (defaultResult.errors[0]?.message ?? 'unknown error'),
            };
        }

        try {
            const file = Gio.File.new_for_path(this._quotesPath);
            const stream = file.create(Gio.FileCreateFlags.PRIVATE, null);
            stream.write_all(new TextEncoder().encode(defaultResult.raw), null);
            stream.close(null);
            return {ok: true, created: true};
        } catch (error) {
            if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                return {ok: true, created: false};
            return {
                ok: false,
                created: false,
                error: `Could not create ${this._quotesPath}: ${errorMessage(error)}`,
            };
        }
    }

    _readQuoteFile(path, requireValid = false) {
        const file = Gio.File.new_for_path(path);

        try {
            if (!file.query_exists(null)) {
                return {
                    ok: false,
                    missing: true,
                    raw: null,
                    errors: [makeIssue(`File not found: ${path}`)],
                    warnings: [],
                };
            }

            const info = file.query_info(
                'standard::size', Gio.FileQueryInfoFlags.NONE, null);
            if (info.get_size() > MAX_FILE_SIZE) {
                return {
                    ok: false,
                    raw: null,
                    errors: [makeIssue(
                        `Quote file is too large (${info.get_size()} bytes; limit is ${MAX_FILE_SIZE}).`)],
                    warnings: [],
                };
            }

            const [success, contents] = file.load_contents(null);
            if (!success) {
                return {
                    ok: false,
                    raw: null,
                    errors: [makeIssue(`Could not read ${path}.`)],
                    warnings: [],
                };
            }

            let text = new TextDecoder('utf-8', {fatal: true}).decode(contents);
            if (text.charCodeAt(0) === 0xFEFF)
                text = text.slice(1);

            let document;
            try {
                document = JSON.parse(text);
            } catch (error) {
                return {
                    ok: false,
                    raw: text,
                    parseError: true,
                    errors: [makeIssue(`Invalid JSON: ${errorMessage(error)}`)],
                    warnings: [],
                };
            }

            const validation = validateQuoteDocument(document);
            const usable = validation.ok || validation.collections.length > 0;
            return {
                ok: requireValid ? validation.ok : usable,
                raw: text,
                document,
                validation,
                errors: validation.errors,
                warnings: validation.warnings,
            };
        } catch (error) {
            return {
                ok: false,
                raw: null,
                errors: [makeIssue(`Could not read ${path}: ${errorMessage(error)}`)],
                warnings: [],
            };
        }
    }

    _writeTextFile(path, text, {createBackup = false} = {}) {
        const target = Gio.File.new_for_path(path);
        const parent = target.get_parent();

        if (parent && !parent.query_exists(null))
            parent.make_directory_with_parents(null);

        let backupPath = null;
        if (createBackup && target.query_exists(null)) {
            backupPath = getBackupPath(path);
            target.copy(
                Gio.File.new_for_path(backupPath),
                Gio.FileCopyFlags.OVERWRITE,
                null,
                null);
        }

        target.replace_contents(
            new TextEncoder().encode(text),
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null);

        return backupPath;
    }
}
