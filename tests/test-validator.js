// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for json-validator.js

import {suite, test, assert, assertEqual, assertMatch, exit} from './test-helpers.js';
import {
    validateQuoteDocument,
    formatIssue,
    formatIssues,
} from '../json-validator.js';

suite('json-validator');

test('accepts a minimal valid document', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{
            id: 'a',
            quotes: [{text: 'Hello'}],
        }],
    });
    assert(result.ok, 'document should be valid');
    assertEqual(result.errors, []);
    assertEqual(result.collections.length, 1);
    assertEqual(result.collections[0].id, 'a');
    assertEqual(result.collections[0].name, 'a', 'name defaults to id');
    assertEqual(result.collections[0].quotes[0].author, '');
});

test('rejects a non-object root', () => {
    for (const value of [null, [], 'string', 42, true]) {
        const result = validateQuoteDocument(value);
        assert(!result.ok, `${JSON.stringify(value)} should be rejected`);
        assert(result.errors.length > 0, 'expected an error');
    }
});

test('rejects missing collections array', () => {
    const result = validateQuoteDocument({version: 1});
    assert(!result.ok);
    assertMatch(formatIssue(result.errors[0]), /collections/);
});

test('warns for missing version and defaults to 1', () => {
    const result = validateQuoteDocument({
        collections: [{id: 'a', quotes: [{text: 'x'}]}],
    });
    assert(result.ok);
    assert(result.warnings.length > 0);
    assertEqual(result.version, 1);
});

test('rejects unsupported versions', () => {
    const result = validateQuoteDocument({version: 2, collections: []});
    assert(!result.ok);
    assertMatch(formatIssue(result.errors[0]), /Unsupported schema version 2/);
});

test('rejects duplicate collection ids', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [
            {id: 'dup', quotes: [{text: 'a'}]},
            {id: 'dup', quotes: [{text: 'b'}]},
        ],
    });
    assert(!result.ok);
    assertMatch(formatIssue(result.errors[0]), /Duplicate collection id/);
    assertEqual(result.collections.length, 1, 'first duplicate kept');
});

test('rejects empty collection id', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{id: '   ', quotes: []}],
    });
    assert(!result.ok);
    assertMatch(formatIssue(result.errors[0]), /non-empty string id/);
});

test('skips invalid quotes but keeps valid ones', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{
            id: 'a',
            quotes: [
                {text: 'first'},
                {text: ''},
                {text: '   '},
                {author: 'no text'},
                'not an object',
                {text: 'last', author: 'Someone'},
            ],
        }],
    });
    assert(!result.ok, 'document with errors is not ok');
    assertEqual(result.collections[0].quotes.length, 2);
    assertEqual(result.collections[0].quotes[0].text, 'first');
    assertEqual(result.collections[0].quotes[1].text, 'last');
    assertEqual(result.collections[0].quotes[1].author, 'Someone');
});

test('rejects a non-string author but keeps the quote out', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{id: 'a', quotes: [{text: 'ok', author: 5}]}],
    });
    assert(!result.ok);
    assertEqual(result.collections[0].quotes.length, 0);
    assertMatch(formatIssue(result.errors[0]), /author/);
});

test('warns on non-string category and ignores it', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{id: 'a', quotes: [{text: 'ok', category: 7}]}],
    });
    assert(result.ok, 'category is optional and should only warn');
    assert(result.warnings.length > 0);
    assertEqual(result.collections[0].quotes[0].category, '');
});

test('accepts an empty collection', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{id: 'empty', name: 'Empty', quotes: []}],
    });
    assert(result.ok);
    assertEqual(result.collections[0].quotes.length, 0);
});

test('trims whitespace from ids, names and authors', () => {
    const result = validateQuoteDocument({
        version: 1,
        collections: [{
            id: '  spaced  ',
            name: '  Named  ',
            quotes: [{text: 'text', author: '  Author  '}],
        }],
    });
    assert(result.ok);
    assertEqual(result.collections[0].id, 'spaced');
    assertEqual(result.collections[0].name, 'Named');
    assertEqual(result.collections[0].quotes[0].author, 'Author');
});

test('warns for empty collections list', () => {
    const result = validateQuoteDocument({version: 1, collections: []});
    assert(result.ok);
    assert(result.warnings.length > 0);
});

test('formats issues with and without a path', () => {
    assertEqual(formatIssue({path: 'a.b', message: 'bad'}), 'a.b: bad');
    assertEqual(formatIssue({message: 'bad'}), 'bad');
    assertEqual(formatIssue(null), '');
});

test('limits formatted issue output', () => {
    const issues = Array.from({length: 15}, (_, i) => ({
        path: `p${i}`,
        message: `m${i}`,
    }));
    const text = formatIssues(issues, 5);
    const lines = text.split('\n');
    assertEqual(lines.length, 6);
    assertMatch(lineAt(lines, 5), /10 more/);
});

function lineAt(lines, index) {
    return lines[index] ?? '';
}

exit();
