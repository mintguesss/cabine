// 顏色換算（不需要模型）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { rgbToLab, labToRgb } from '../lib/colors.js';

test('Lab 和 RGB 來回換算不失真', () => {
  for (const c of [[255, 255, 255], [0, 0, 0], [233, 217, 194], [120, 30, 200], [10, 200, 90], [62, 42, 30]]) {
    assert.deepEqual(labToRgb(rgbToLab(c)), c);
  }
});
