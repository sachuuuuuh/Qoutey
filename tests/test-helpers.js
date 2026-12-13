// SPDX-License-Identifier: GPL-2.0-or-later
// Minimal assertion helpers for the GJS test suite.

let passed = 0;
let failed = 0;
const failures = [];
let currentSuite = '';

export function suite(name) {
    currentSuite = name;
    print(`\n▶ ${name}`);
}

export function test(name, fn) {
    try {
        fn();
        passed++;
        print(`  ✓ ${name}`);
    } catch (error) {
        failed++;
        failures.push({suite: currentSuite, name, error});
        print(`  ✗ ${name}`);
        print(`      ${error.message}`);
    }
}

export function assert(condition, message = 'Assertion failed') {
    if (!condition)
        throw new Error(message);
}

export function assertEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${message}\n      expected: ${e}\n      actual:   ${a}`.trim());
}

export function assertNull(actual, message = '') {
    if (actual !== null)
        throw new Error(`${message}\n      expected: null\n      actual:   ${JSON.stringify(actual)}`.trim());
}

export function assertMatch(actual, regex, message = '') {
    if (!regex.test(actual))
        throw new Error(`${message}\n      expected match: ${regex}\n      actual: ${actual}`.trim());
}

export function summary() {
    print(`\n${'─'.repeat(48)}`);
    print(`Results: ${passed} passed, ${failed} failed`);
    if (failed > 0) {
        print('\nFailures:');
        for (const failure of failures)
            print(`  • ${failure.suite} › ${failure.name}: ${failure.error.message}`);
    }
    return failed;
}

export function exit() {
    const failuresCount = summary();
    imports.system.exit(failuresCount > 0 ? 1 : 0);
}
