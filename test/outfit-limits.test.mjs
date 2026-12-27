// 自己搭、多選存成一套：同一類選太多不能存
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overLimit } from '../public/js/outfit-limits.js';

const it = (category, extra = {}) => ({ id: Math.random().toString(36), category, ...extra });
const over = (...items) => overLimit(items).map((g) => [g.group, g.items.length, g.max]);

test('冬天：發熱衣＋上衣＋外套可以', () => {
  assert.deepEqual(over(it('內衣', { baseLayer: true }), it('上衣'), it('外套'), it('下身')), []);
});
test('三件上衣：有外套可以，沒有外套不行', () => {
  const tops = [it('上衣'), it('上衣'), it('上衣')];
  assert.deepEqual(over(...tops, it('外套')), []);
  assert.deepEqual(over(...tops), [['上衣', 3, 2]]);
});
test('四件上衣：有外套也不行', () => {
  assert.deepEqual(over(it('上衣'), it('上衣'), it('上衣'), it('上衣'), it('外套')), [['上衣', 4, 3]]);
});
test('發熱衣不佔內衣的件數', () => {
  assert.deepEqual(over(it('內衣'), it('內衣'), it('內衣', { baseLayer: true })), []);
  assert.deepEqual(over(it('內衣', { baseLayer: true }), it('內衣', { baseLayer: true })), [['打底衣', 2, 1]]);
});
test('好幾類都太多：每一類都列出來', () => {
  assert.deepEqual(over(it('下身'), it('下身'), it('外套'), it('外套')), [['下身', 2, 1], ['外套', 2, 1]]);
});
