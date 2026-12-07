// 試穿與商品圖提示的組合規則（不需要模型）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeForTryOn, tryOnGarments, tryOnPasses, addPass, textureOf } from '../lib/flatten.js';

const item = (id, category, subcategory, color, extra = {}) => ({
  id, category, subcategory, colors: [{ name: color }], pattern: '素色', images: { flat: id + '.webp' }, ...extra,
});
const tee = item('t', '上衣', 'T恤', '炭灰');
const shirt = item('s', '上衣', '古巴領短袖襯衫', '灰綠', { pattern: '刺繡' });
const jacket = item('j', '外套', '棒球外套', '黑');
const pants = item('p', '下身', '縮口褲', '黑');

test('試穿描述寫出顏色和品項（內搭才不會被畫成白色）', () => {
  assert.equal(describeForTryOn(tee), 'charcoal gray t-shirt');
  assert.match(describeForTryOn(shirt), /^sage green embroidered .*shirt$/);
  // 印花 T 恤的品項本身就有 print，不重複
  assert.equal(describeForTryOn(item('x', '上衣', '印花T恤', '米白', { pattern: '印花' })).match(/print/g).length, 1);
});

test('襯衫＋外套分兩次穿：先穿裡面的，再加外套並附上要留著的上衣', () => {
  const g = tryOnGarments([jacket, pants, shirt, tee]);
  assert.deepEqual(g.map((x) => x.kind), ['top', 'open_shirt', 'pants', 'outer']);
  const passes = tryOnPasses(g);
  assert.deepEqual(passes, [[0, 1, 2], [3]]);
  const second = addPass(g, passes);
  assert.deepEqual(second.map((x) => x.kind), ['outer', 'keep', 'keep']);
  assert.match(second[1].desc, /shirt, worn open$/);
  assert.equal(second[2].desc, 'charcoal gray t-shirt');
});

test('只有一件上衣時一次穿完', () => {
  assert.equal(tryOnPasses(tryOnGarments([tee, jacket, pants])), null);
  assert.equal(tryOnPasses(tryOnGarments([tee, shirt, pants])), null);
});

test('商品圖保留布料紋理', () => {
  assert.equal(textureOf(item('a', '內衣', '高領發熱衣', '黑')), 'ribbed knit');
  assert.equal(textureOf(item('b', '上衣', '毛衣', '白')), 'knit');
  assert.equal(textureOf(item('c', '外套', '刷毛外套', '灰')), 'fleece');
  assert.equal(textureOf(tee), '');
});

test('全身照建議範圍：只框最大的那個人，框成 3:4、不超出照片', async () => {
  const { mainPersonBox, frameAround } = await import('../lib/tryon-compose.js');
  const w = 400, h = 300, m = new Uint8Array(w * h);
  const fill = (x1, y1, x2, y2) => { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) m[y * w + x] = 255; };
  fill(180, 100, 220, 250); // 主角
  fill(10, 200, 14, 215);   // 遠處路人
  fill(190, 255, 210, 270); // 被切開的鞋子
  const b = mainPersonBox(m, w, h);
  assert.deepEqual(b, { area: b.area, x1: 180, y1: 100, x2: 220, y2: 270 });
  const f = frameAround(b, w, h);
  assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= 1 + 1e-9 && f.y + f.h <= 1 + 1e-9);
  assert.ok(Math.abs((f.w * w) / (f.h * h) - 0.75) < 0.01, '要是 3:4');
  assert.ok(f.y * h <= 100 && (f.y + f.h) * h >= 270, '頭到腳都要在框裡');
});
