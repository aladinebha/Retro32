import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printable } from './protocol.ts';

test('printable keeps ordinary text, accents, other scripts and emoji', () => {
  assert.equal(printable('Café — 日本語 😀 naïve'), 'Café — 日本語 😀 naïve');
  assert.equal(printable('e\u0301 (an e and a combining accent)'), 'e\u0301 (an e and a combining accent)');
});

test('printable replaces what prints nothing or reorders text: controls, escapes, bidirectional and zero-width characters, fillers and variation selectors', () => {
  const hidden = [
    0x00, 0x07, 0x1b, 0x7f, 0x85, 0x9b, 0x061c, 0x00ad, 0x034f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180b, 0x180e, 0x180f, 0x200b, 0x200e, 0x202e, 0x2060, 0x2066,
    0x206a, 0x206f, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xfffc, 0x0600, 0x070f, 0x08e2, 0x1d173, 0x1d17a, 0xe0001, 0xe0041, 0xe0100,
    0xe01ef, 0xe000, 0xd800,
  ];
  for (const c of hidden) {
    const shown = printable(`a${String.fromCodePoint(c)}b`);
    assert.equal(shown, 'a b', `U+${c.toString(16).toUpperCase().padStart(4, '0')} is replaced`);
  }
});

test('printable puts a name on one line, cuts it at the limit and cannot forge a prompt', () => {
  assert.equal(printable('line one\nApprove? [y/N] y\n\u001b[2J'), 'line one Approve? [y/N] y [2J');
  assert.equal(printable('x'.repeat(100)).length, 64);
  assert.equal(printable('x'.repeat(100), 10), `${'x'.repeat(9)}…`);
});
