// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for quote-format.js

import {suite, test, assertEqual, exit} from './test-helpers.js';
import {flattenText, formatQuote, formatFullQuote} from '../quote-format.js';

suite('quote-format');

test('flattenText collapses newlines and whitespace', () => {
    assertEqual(flattenText('a\nb'), 'a b');
    assertEqual(flattenText('  a   b  '), 'a b');
    assertEqual(flattenText('a\n\n  b\nc'), 'a b c');
    assertEqual(flattenText(null), '');
    assertEqual(flattenText(42), '');
});

test('formatQuote appends the author', () => {
    assertEqual(
        formatQuote({text: 'Hello', author: 'World'}),
        'Hello — World');
});

test('formatQuote omits the author when disabled', () => {
    assertEqual(
        formatQuote({text: 'Hello', author: 'World'}, {showAuthor: false}),
        'Hello');
});

test('formatQuote omits an empty author', () => {
    assertEqual(formatQuote({text: 'Hello', author: ''}), 'Hello');
    assertEqual(formatQuote({text: 'Hello'}), 'Hello');
});

test('formatQuote flattens multiline text', () => {
    assertEqual(
        formatQuote({text: 'line one\nline two', author: 'A'}),
        'line one line two — A');
});

test('formatQuote handles null', () => {
    assertEqual(formatQuote(null), '');
    assertEqual(formatQuote(undefined), '');
});

test('formatFullQuote preserves line breaks', () => {
    assertEqual(
        formatFullQuote({text: 'line one\nline two', author: 'A'}),
        'line one\nline two — A');
    assertEqual(formatFullQuote({text: 'no author'}), 'no author');
    assertEqual(formatFullQuote(null), '');
});

exit();
