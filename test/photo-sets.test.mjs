// 照片裡穿在一起的衣服：存完建議存成穿搭時，一人（人台）一套，不會把三套混成一套
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outfitsFrom } from '../public/js/photo-sets.js';

const it = (id, category) => ({ id, category, name: id });

test('一個人：上衣＋裙子＋項鍊是一套', () => {
  const sets = outfitsFrom([{ item: it('t', '上衣'), figure: 0 }, { item: it('s', '下身'), figure: 0 }, { item: it('n', '配件'), figure: 0 }]);
  assert.deepEqual(sets.map((s) => s.map((i) => i.id)), [['t', 's', 'n']]);
});

test('三個人台：各自上衣配裙子，分成三套', () => {
  const saved = [0, 1, 2].flatMap((f) => [{ item: it('t' + f, '上衣'), figure: f }, { item: it('s' + f, '下身'), figure: f }]);
  const sets = outfitsFrom(saved);
  assert.equal(sets.length, 3);
  for (const s of sets) assert.deepEqual(s.map((i) => i.category).sort(), ['上衣', '下身'].sort());
});

test('沒有分人的資訊、卻有三件洋裝：不猜', () => {
  assert.deepEqual(outfitsFrom(['a', 'b', 'c'].map((id) => ({ item: it(id, '洋裝連身') }))), []);
});

test('只有一件上衣、或洋裝又配裙子：不算一套', () => {
  assert.deepEqual(outfitsFrom([{ item: it('t', '上衣'), figure: 0 }, { item: it('n', '配件'), figure: 0 }]), []);
  assert.deepEqual(outfitsFrom([{ item: it('d', '洋裝連身'), figure: 0 }, { item: it('s', '下身'), figure: 0 }]), []);
});
