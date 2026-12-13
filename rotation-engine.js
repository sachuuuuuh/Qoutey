// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Sachu
//
// Quote selection and rotation. No GNOME Shell or GTK imports: this module is
// shared by the shell process, the preferences process and the test suite.

export const RotationMode = Object.freeze({
    RANDOM: 'random',
    SEQUENTIAL: 'sequential',
    DAILY: 'daily',
});

export const ROTATION_MODES = Object.freeze(Object.values(RotationMode));

/** Interval values offered by the preferences UI, in seconds. */
export const ROTATION_INTERVALS = Object.freeze([30, 60, 300, 600, 900, 1800, 3600]);

const DEFAULT_INTERVAL = 300;
const MIN_INTERVAL = 30;
const MAX_INTERVAL = 3600;

/**
 * @param {unknown} value
 * @returns {string} a valid rotation mode
 */
export function normalizeMode(value) {
    return ROTATION_MODES.includes(value) ? value : RotationMode.RANDOM;
}

/**
 * Clamp an interval to the range accepted by the schema.
 *
 * @param {unknown} value
 * @returns {number} interval in seconds
 */
export function normalizeInterval(value) {
    if (!Number.isFinite(value))
        return DEFAULT_INTERVAL;
    return Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, Math.trunc(value)));
}

/**
 * The identity of a quote. Used to keep the displayed quote stable when the
 * JSON file is reloaded or the same collection is re-selected.
 *
 * @param {{text?: string, author?: string}|null|undefined} quote
 * @returns {string}
 */
export function quoteKey(quote) {
    if (!quote)
        return '';
    // A JSON tuple is unambiguous even if the text itself contains a NUL.
    return JSON.stringify([quote.text ?? '', quote.author ?? '']);
}

/**
 * A local calendar date key, e.g. "2026-12-13".
 *
 * @param {Date} date
 * @returns {string}
 */
export function dayKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function localDayNumber(date) {
    // Build a UTC date from local calendar fields so DST changes do not shift
    // the daily index.
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

/**
 * Deterministic quote index for a local day.
 *
 * @param {number} count
 * @param {Date} date
 * @returns {number}
 */
export function dailyIndexForDate(count, date = new Date()) {
    if (count <= 0)
        return -1;
    const day = localDayNumber(date);
    return ((day % count) + count) % count;
}

/**
 * Pick a random index, never returning `previousIndex` when there is more than
 * one quote.
 *
 * @param {number} count
 * @param {number} previousIndex
 * @param {() => number} random
 * @returns {number}
 */
export function pickRandomIndex(count, previousIndex = -1, random = Math.random) {
    if (count <= 0)
        return -1;
    if (count === 1)
        return 0;

    // Without a previous index every quote is eligible. Draw directly from the
    // whole range so the final quote is not systematically skipped.
    if (previousIndex < 0 || previousIndex >= count) {
        const pick = Math.floor(random() * count);
        return Math.min(count - 1, Math.max(0, pick));
    }

    // Draw from the count-1 eligible indices, then shift past the previous one.
    let pick = Math.floor(random() * (count - 1));
    if (pick < 0)
        pick = 0;
    if (pick >= count - 1)
        pick = count - 2;

    if (pick >= previousIndex)
        pick++;
    return pick;
}

/**
 * Seconds until the next local midnight. Used to schedule daily rotation.
 *
 * @param {Date} date
 * @returns {number}
 */
export function secondsUntilNextLocalMidnight(date = new Date()) {
    const next = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate() + 1,
        0, 0, 2, 0);
    const seconds = Math.ceil((next.getTime() - date.getTime()) / 1000);
    return Math.max(1, seconds);
}

/**
 * Stateful quote rotator.
 *
 * The rotator owns choice logic only; the caller owns timers and display
 * updates. It is intentionally possible to inject the clock and RNG for tests.
 */
export class QuoteRotator {
    constructor({
        mode = RotationMode.RANDOM,
        random = Math.random,
        now = () => new Date(),
    } = {}) {
        this._mode = normalizeMode(mode);
        this._random = random;
        this._now = now;
        this._quotes = [];
        this._index = -1;
        this._dailyOverride = null;
    }

    get mode() {
        return this._mode;
    }

    get length() {
        return this._quotes.length;
    }

    get quotes() {
        return this._quotes;
    }

    get currentIndex() {
        return this._index;
    }

    get current() {
        if (this._index < 0 || this._index >= this._quotes.length)
            return null;
        return this._quotes[this._index] ?? null;
    }

    /**
     * Change the rotation mode. The current quote is kept when possible; daily
     * mode moves to the quote for today.
     *
     * @param {string} mode
     */
    setMode(mode) {
        const nextMode = normalizeMode(mode);
        if (nextMode === this._mode)
            return;

        this._mode = nextMode;
        if (this._quotes.length === 0) {
            this._index = -1;
            return;
        }

        if (this._mode === RotationMode.DAILY)
            this._selectDailyQuote();
        else if (this._index < 0 || this._index >= this._quotes.length)
            this._selectInitialQuote();
    }

    /**
     * Replace the quote list. If the current quote still exists in the new
     * list, it stays selected so file reloads do not cause flicker.
     *
     * @param {Array<object>} quotes
     */
    setQuotes(quotes) {
        const previousQuote = this.current;
        const previousKey = quoteKey(previousQuote);

        this._quotes = Array.isArray(quotes) ? quotes : [];

        if (this._quotes.length === 0) {
            this._index = -1;
            this._dailyOverride = null;
            return;
        }

        if (previousKey) {
            const existingIndex = this._quotes.findIndex(
                quote => quoteKey(quote) === previousKey);
            if (existingIndex >= 0) {
                this._index = existingIndex;
                if (this._dailyOverride?.day === dayKey(this._now()))
                    this._dailyOverride.key = previousKey;
                return;
            }
        }

        this._index = -1;
        this._dailyOverride = null;
        this._selectInitialQuote();
    }

    /**
     * Advance to the next quote.
     *
     * @param {{manual?: boolean}} options
     * @returns {object|null} the selected quote
     */
    next({manual = false} = {}) {
        if (this._quotes.length === 0) {
            this._index = -1;
            return null;
        }

        if (this._mode === RotationMode.DAILY) {
            const today = dayKey(this._now());

            if (!manual) {
                this._selectDailyQuote();
                return this.current;
            }

            this._index = (Math.max(this._index, -1) + 1) % this._quotes.length;
            this._dailyOverride = {
                day: today,
                key: quoteKey(this.current),
            };
            return this.current;
        }

        if (this._mode === RotationMode.SEQUENTIAL) {
            this._index = this._index < 0
                ? 0
                : (this._index + 1) % this._quotes.length;
        } else {
            this._index = pickRandomIndex(
                this._quotes.length, this._index, this._random);
        }

        return this.current;
    }

    _selectInitialQuote() {
        if (this._quotes.length === 0) {
            this._index = -1;
            return;
        }

        switch (this._mode) {
        case RotationMode.DAILY:
            this._selectDailyQuote();
            break;
        case RotationMode.SEQUENTIAL:
            this._index = 0;
            break;
        default:
            this._index = pickRandomIndex(this._quotes.length, -1, this._random);
            break;
        }
    }

    _selectDailyQuote() {
        const today = dayKey(this._now());

        if (this._dailyOverride?.day === today) {
            const overrideIndex = this._quotes.findIndex(
                quote => quoteKey(quote) === this._dailyOverride.key);
            if (overrideIndex >= 0) {
                this._index = overrideIndex;
                return;
            }
            this._dailyOverride = null;
        }

        this._index = dailyIndexForDate(this._quotes.length, this._now());
    }
}
