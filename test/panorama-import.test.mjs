import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePanoramaDimensions } from '../public/panorama-import.js';
test('accepts full size 2:1 panoramas and rejects ordinary photos and thumbnails', () => {
  assert.doesNotThrow(() => validatePanoramaDimensions(10000,5000));
  assert.throws(() => validatePanoramaDimensions(4000,3000), /2:1/);
  assert.throws(() => validatePanoramaDimensions(400,200), /1024/);
});
