import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardName, isSoftware, mayAsk } from './card.ts';

test('the name of the card is read out of what browsers say', () => {
  for (const [said, name] of [
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce RTX 4060'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.8681)', 'Intel UHD Graphics 630'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 'Apple M1'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar', 'NVIDIA GeForce GTX 980'],
    ['NVIDIA GeForce GTX 1080/PCIe/SSE2', 'NVIDIA GeForce GTX 1080'],
    ['Apple GPU', 'Apple GPU'],
    ['WebKit WebGL', undefined],
    ['', undefined],
  ] as const)
    assert.equal(cardName(said), name, said);
});

test('drawing without a card is known', () => {
  assert.ok(isSoftware('Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver'));
  assert.ok(isSoftware('Microsoft Basic Render Driver'));
  assert.ok(!isSoftware('NVIDIA GeForce RTX 4060'));
});

test('on Windows the page does not ask', () => {
  assert.equal(mayAsk('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), false);
  assert.equal(mayAsk('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), true);
});
