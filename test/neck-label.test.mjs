import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findNeckLabel, fillMask } from '../lib/neck-label.js';
import { labelCheck } from '../lib/flatten.js';

// 假的商品圖：200×200，中間一塊灰色的衣服（透明背景），可選擇在領口正中間畫一塊紅色領標
function shirt({ label = false, logoAt = null } = {}) {
  const w = 200, h = 200, d = new Uint8Array(w * h * 4);
  for (let y = 20; y < 190; y++) for (let x = 20; x < 180; x++) {
    const i = (y * w + x) * 4;
    d[i] = 120; d[i + 1] = 120; d[i + 2] = 125; d[i + 3] = 255;
  }
  const square = (x1, y1, s, rgb) => {
    for (let y = y1; y < y1 + s; y++) for (let x = x1; x < x1 + s; x++) {
      const i = (y * w + x) * 4;
      d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2];
    }
  };
  if (label) square(95, 26, 8, [200, 30, 30]);
  if (logoAt) square(logoAt[0], logoAt[1], 10, [240, 240, 240]);
  return { d, w, h };
}

test('領口正中間的一小塊領標找得到，補完和布料同色', () => {
  const { d, w, h } = shirt({ label: true });
  const found = findNeckLabel(d, w, h);
  assert.ok(found);
  assert.ok(found.box.x1 >= 94 && found.box.x2 <= 103);
  fillMask(d, w, h, found.mask, 2);
  const i = (30 * w + 99) * 4;
  assert.ok(Math.abs(d[i] - 120) < 6 && Math.abs(d[i + 1] - 120) < 6, `補完的顏色 ${d[i]},${d[i + 1]},${d[i + 2]}`);
});

test('沒有領標、或圖案在胸口（不在領口）：不動', () => {
  assert.equal(findNeckLabel(...Object.values(shirt())), null);
  const { d, w, h } = shirt({ logoAt: [95, 90] });
  assert.equal(findNeckLabel(d, w, h), null);
});

test('只在套頭上衣、洋裝找領標', () => {
  assert.ok(labelCheck('上衣', 'T恤'));
  assert.ok(labelCheck('洋裝連身', '洋裝'));
  assert.ok(!labelCheck('上衣', '帽T'));
  assert.ok(!labelCheck('上衣', '短袖襯衫'));
  assert.ok(!labelCheck('外套', '防風外套'));
});
