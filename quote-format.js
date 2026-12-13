// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Small formatting helpers shared by the panel label and the preferences
// preview. They do not import any toolkit.

/**
 * Collapse whitespace and newlines for single-line panel display.
 *
 * @param {string} text
 * @returns {string}
 */
export function flattenText(text) {
    if (typeof text !== 'string')
        return '';
    return text.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Format a quote for the single-line panel label.
 *
 * @param {{text?: string, author?: string}|null|undefined} quote
 * @param {{showAuthor?: boolean}} options
 * @returns {string}
 */
export function formatQuote(quote, {showAuthor = true} = {}) {
    if (!quote)
        return '';

    const text = flattenText(quote.text);
    const author = showAuthor ? flattenText(quote.author) : '';
    return author ? `${text} — ${author}` : text;
}

/**
 * Format a quote in full, preserving intentional line breaks. Suitable for
 * tooltips, accessible names and menu headers.
 *
 * @param {{text?: string, author?: string}|null|undefined} quote
 * @returns {string}
 */
export function formatFullQuote(quote) {
    if (!quote)
        return '';

    const text = typeof quote.text === 'string' ? quote.text : '';
    const author = typeof quote.author === 'string' ? quote.author.trim() : '';
    return author ? `${text} — ${author}` : text;
}
