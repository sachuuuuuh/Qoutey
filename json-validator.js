// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Validation for the quote JSON document. This module is deliberately free of
// GNOME Shell, GTK and other UI imports so it can be used by the extension, the
// preferences process and the test suite.

const MAX_ISSUES = 100;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function makeIssue(path, message) {
    return {path, message};
}

/**
 * Validate and normalise a parsed quote document.
 *
 * The returned `collections` array contains only the entries that could be
 * used. Invalid quotes are skipped, but valid quotes in the same document are
 * still returned. Callers can decide whether to reject the whole document
 * based on `ok`, while still being able to display what was understood.
 *
 * @param {unknown} document parsed JSON value
 * @returns {{
 *   ok: boolean,
 *   version: number,
 *   collections: Array<object>,
 *   errors: Array<{path: string, message: string}>,
 *   warnings: Array<{path: string, message: string}>,
 * }}
 */
export function validateQuoteDocument(document) {
    const errors = [];
    const warnings = [];
    const collections = [];
    const seenIds = new Set();

    const addError = (path, message) => {
        if (errors.length < MAX_ISSUES)
            errors.push(makeIssue(path, message));
        else if (errors.length === MAX_ISSUES)
            errors.push(makeIssue('', 'Too many errors; remaining errors were omitted.'));
    };
    const addWarning = (path, message) => {
        if (warnings.length < MAX_ISSUES)
            warnings.push(makeIssue(path, message));
    };

    if (!isPlainObject(document)) {
        addError('', 'The document root must be a JSON object.');
        return {ok: false, version: 1, collections, errors, warnings};
    }

    if (document.version === undefined)
        addWarning('version', 'Missing schema version; assuming version 1.');
    else if (!Number.isInteger(document.version))
        addError('version', 'The schema version must be an integer.');
    else if (document.version !== 1)
        addError('version', `Unsupported schema version ${document.version}; expected version 1.`);

    if (!Array.isArray(document.collections)) {
        addError('collections', 'The "collections" field must be an array.');
        return {ok: errors.length === 0, version: 1, collections, errors, warnings};
    }

    if (document.collections.length === 0)
        addWarning('collections', 'The document contains no collections.');

    document.collections.forEach((rawCollection, collectionIndex) => {
        const collectionPath = `collections[${collectionIndex}]`;

        if (!isPlainObject(rawCollection)) {
            addError(collectionPath, 'Each collection must be a JSON object.');
            return;
        }

        const id = typeof rawCollection.id === 'string'
            ? rawCollection.id.trim()
            : '';

        if (!id) {
            addError(`${collectionPath}.id`, 'Each collection needs a non-empty string id.');
            return;
        }

        if (seenIds.has(id)) {
            addError(`${collectionPath}.id`, `Duplicate collection id "${id}".`);
            return;
        }
        seenIds.add(id);

        let name = id;
        if (rawCollection.name !== undefined) {
            if (typeof rawCollection.name === 'string' && rawCollection.name.trim())
                name = rawCollection.name.trim();
            else
                addWarning(`${collectionPath}.name`, 'The name must be a non-empty string; using the id instead.');
        }

        let description = '';
        if (rawCollection.description !== undefined) {
            if (typeof rawCollection.description === 'string')
                description = rawCollection.description;
            else
                addWarning(`${collectionPath}.description`, 'The description must be a string; ignoring it.');
        }

        if (!Array.isArray(rawCollection.quotes)) {
            addError(`${collectionPath}.quotes`, 'The "quotes" field must be an array.');
            return;
        }

        const quotes = [];
        rawCollection.quotes.forEach((rawQuote, quoteIndex) => {
            const quotePath = `${collectionPath}.quotes[${quoteIndex}]`;

            if (!isPlainObject(rawQuote)) {
                addError(quotePath, 'Each quote must be a JSON object with a "text" field.');
                return;
            }

            if (typeof rawQuote.text !== 'string' || rawQuote.text.trim().length === 0) {
                addError(`${quotePath}.text`, 'The quote text must be a non-empty string.');
                return;
            }

            let author = '';
            if (rawQuote.author !== undefined && rawQuote.author !== null) {
                if (typeof rawQuote.author !== 'string') {
                    addError(`${quotePath}.author`, 'The author must be a string when present.');
                    return;
                }
                author = rawQuote.author.trim();
            }

            let category = '';
            if (rawQuote.category !== undefined && rawQuote.category !== null) {
                if (typeof rawQuote.category === 'string')
                    category = rawQuote.category.trim();
                else
                    addWarning(`${quotePath}.category`, 'The category must be a string when present; ignoring it.');
            }

            quotes.push({
                text: rawQuote.text,
                author,
                category,
            });
        });

        collections.push({
            id,
            name,
            description,
            quotes,
        });
    });

    return {
        ok: errors.length === 0,
        version: 1,
        collections,
        errors,
        warnings,
    };
}

/**
 * Format a validation issue as a single human-readable line.
 *
 * @param {{path?: string, message: string}} issue
 * @returns {string}
 */
export function formatIssue(issue) {
    if (!issue)
        return '';
    return issue.path ? `${issue.path}: ${issue.message}` : issue.message;
}

/**
 * Format a list of issues, optionally limiting the number of lines.
 *
 * @param {Array<{path?: string, message: string}>} issues
 * @param {number} limit
 * @returns {string}
 */
export function formatIssues(issues, limit = 10) {
    const lines = issues.slice(0, limit).map(formatIssue);
    if (issues.length > limit)
        lines.push(`…and ${issues.length - limit} more.`);
    return lines.join('\n');
}
