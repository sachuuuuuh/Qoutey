// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for rotation-engine.js

import {suite, test, assert, assertEqual, exit} from './test-helpers.js';
import {
    QuoteRotator,
    RotationMode,
    normalizeMode,
    normalizeInterval,
    pickRandomIndex,
    dailyIndexForDate,
    secondsUntilNextLocalMidnight,
    dayKey,
    quoteKey,
} from '../rotation-engine.js';

const QUOTES = [
    {text: 'one', author: 'A'},
    {text: 'two', author: 'B'},
    {text: 'three', author: 'C'},
    {text: 'four', author: 'D'},
];

suite('rotation-engine');

test('normalizes modes', () => {
    assertEqual(normalizeMode('random'), 'random');
    assertEqual(normalizeMode('sequential'), 'sequential');
    assertEqual(normalizeMode('daily'), 'daily');
    assertEqual(normalizeMode('bogus'), 'random');
    assertEqual(normalizeMode(undefined), 'random');
});

test('clamps intervals', () => {
    assertEqual(normalizeInterval(30), 30);
    assertEqual(normalizeInterval(3600), 3600);
    assertEqual(normalizeInterval(1), 30);
    assertEqual(normalizeInterval(99999), 3600);
    assertEqual(normalizeInterval(300.7), 300);
    assertEqual(normalizeInterval('x'), 300);
});

test('pickRandomIndex never repeats the previous index', () => {
    for (let previous = 0; previous < QUOTES.length; previous++) {
        for (let trial = 0; trial < 100; trial++) {
            const index = pickRandomIndex(QUOTES.length, previous, Math.random);
            assert(index !== previous, `picked ${index} after ${previous}`);
            assert(index >= 0 && index < QUOTES.length, 'index in range');
        }
    }
});

test('pickRandomIndex handles zero and one quote', () => {
    assertEqual(pickRandomIndex(0, -1), -1);
    assertEqual(pickRandomIndex(1, 0), 0);
    assertEqual(pickRandomIndex(1, -1), 0);
});

test('pickRandomIndex covers every index', () => {
    const seen = new Set();
    for (let i = 0; i < 500; i++)
        seen.add(pickRandomIndex(QUOTES.length, -1, Math.random));
    assertEqual([...seen].sort(), [0, 1, 2, 3]);
});

test('sequential advances and wraps', () => {
    const rotator = new QuoteRotator({mode: RotationMode.SEQUENTIAL});
    rotator.setQuotes(QUOTES);
    assertEqual(rotator.current.text, 'one');
    assertEqual(rotator.next().text, 'two');
    assertEqual(rotator.next().text, 'three');
    assertEqual(rotator.next().text, 'four');
    assertEqual(rotator.next().text, 'one');
});

test('random avoids repeating the current quote', () => {
    const rotator = new QuoteRotator({mode: RotationMode.RANDOM});
    rotator.setQuotes(QUOTES);
    let previous = rotator.currentIndex;
    for (let i = 0; i < 200; i++) {
        rotator.next();
        assert(rotator.currentIndex !== previous,
            `repeat at iteration ${i}: ${previous}`);
        previous = rotator.currentIndex;
    }
});

test('random with a single quote is stable', () => {
    const rotator = new QuoteRotator({mode: RotationMode.RANDOM});
    rotator.setQuotes([QUOTES[0]]);
    for (let i = 0; i < 5; i++)
        assertEqual(rotator.next().text, 'one');
});

test('empty list yields null and -1', () => {
    const rotator = new QuoteRotator();
    rotator.setQuotes([]);
    assertEqual(rotator.currentIndex, -1);
    assertEqual(rotator.current, null);
    assertEqual(rotator.next(), null);
});

test('setQuotes preserves the current quote across reload', () => {
    const rotator = new QuoteRotator({mode: RotationMode.SEQUENTIAL});
    rotator.setQuotes(QUOTES);
    rotator.next();
    rotator.next();
    assertEqual(rotator.current.text, 'three');

    rotator.setQuotes([...QUOTES, {text: 'five', author: 'E'}]);
    assertEqual(rotator.current.text, 'three',
        'current quote should stay selected');
});

test('setQuotes selects a new quote when the current one disappears', () => {
    const rotator = new QuoteRotator({mode: RotationMode.SEQUENTIAL});
    rotator.setQuotes(QUOTES);
    rotator.next();
    rotator.setQuotes([{text: 'new', author: 'N'}]);
    assertEqual(rotator.current.text, 'new');
});

test('changing mode keeps a valid selection', () => {
    const rotator = new QuoteRotator({mode: RotationMode.SEQUENTIAL});
    rotator.setQuotes(QUOTES);
    rotator.next();
    rotator.setMode(RotationMode.RANDOM);
    assertEqual(rotator.mode, 'random');
    assert(rotator.current !== null, 'still selected');
    rotator.setMode(RotationMode.SEQUENTIAL);
    assertEqual(rotator.current.text, 'two');
});

test('daily mode derives a deterministic index per day', () => {
    const day = new Date(2026, 11, 13, 10, 0, 0);
    const result = dailyIndexForDate(QUOTES.length, day);
    assert(result >= 0 && result < QUOTES.length);
    assertEqual(result, dailyIndexForDate(QUOTES.length, day));
    assertEqual(dayKey(day), '2026-12-13');
});

test('daily mode manual next overrides for the current day', () => {
    const now = new Date(2026, 11, 13, 9, 0, 0);
    const rotator = new QuoteRotator({
        mode: RotationMode.DAILY,
        now: () => now,
    });
    rotator.setQuotes(QUOTES);
    const automatic = rotator.current.text;

    const manual = rotator.next({manual: true});
    assert(manual.text !== automatic, 'manual next changes the quote');
    assertEqual(rotator.next({manual: false}).text, manual.text,
        'non-manual next keeps the override');
});

test('daily override resets on a new day', () => {
    let now = new Date(2026, 11, 13, 9, 0, 0);
    const rotator = new QuoteRotator({
        mode: RotationMode.DAILY,
        now: () => now,
    });
    rotator.setQuotes(QUOTES);
    const manual = rotator.next({manual: true}).text;

    now = new Date(2026, 11, 14, 0, 0, 5);
    const nextDay = rotator.next({manual: false});
    assert(nextDay !== null, 'a quote is selected on the new day');
    assertEqual(nextDay.text, QUOTES[dailyIndexForDate(QUOTES.length, now)].text,
        'falls back to the deterministic day quote');
    assert(manual !== undefined);
});

test('changing to daily mode selects the daily quote', () => {
    const now = new Date(2026, 11, 13, 12, 0, 0);
    const rotator = new QuoteRotator({
        mode: RotationMode.SEQUENTIAL,
        now: () => now,
    });
    rotator.setQuotes(QUOTES);
    rotator.setMode(RotationMode.DAILY);
    assertEqual(rotator.current.text,
        QUOTES[dailyIndexForDate(QUOTES.length, now)].text);
});

test('seconds until midnight is within one day', () => {
    const seconds = secondsUntilNextLocalMidnight(new Date(2026, 11, 13, 12, 0, 0));
    assert(seconds >= 1 && seconds <= 86400, `got ${seconds}`);
});

test('quoteKey distinguishes author', () => {
    assert(quoteKey({text: 'a', author: 'x'}) !== quoteKey({text: 'a', author: 'y'}));
    assertEqual(quoteKey(null), '');
});

exit();
