import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cabine-learned-'));
const learned = await import('../lib/learned.js');
const { hemOf } = await import('../lib/pipeline.js');
const { describeForTryOn, tryOnGarments } = await import('../lib/flatten.js');

const unit = (a) => { const n = Math.hypot(...a); return Float32Array.from(a, (x) => x / n); };
const A = unit([1, 0, 0, 0.1]), nearA = unit([1, 0.1, 0, 0.1]), B = unit([0.6, 0.8, 0, 0]);

test('改過的欄位：刪掉重傳同一件會套回去，別件、別人、別類不會', async () => {
  const fixes = learned.changed({ neckline: undefined, sleeve: '無袖', length: '一般' }, { neckline: '平口', sleeve: '長袖', length: '一般', name: '黑上衣' });
  assert.deepEqual(fixes, { sleeve: '長袖', neckline: '平口' });
  await learned.remember('a', { vec: A, category: '上衣', fixes });
  await learned.forget('a');
  assert.deepEqual(learned.recall(nearA, { category: '上衣' }), fixes);
  assert.deepEqual(learned.recall(B, { category: '上衣' }), {});
  assert.deepEqual(learned.recall(nearA, { category: '下身' }), {});
  assert.deepEqual(learned.recall(nearA, { category: '上衣', owner: 'x' }), {});
});

test('沒改過的衣物刪掉後不留紀錄；後來再改以新的為準', async () => {
  await learned.remember('b', { vec: B, category: '上衣' });
  await learned.forget('b');
  assert.equal(learned.hasVec('b'), false);
  await learned.remember('a', { fixes: { neckline: 'V領' } });
  assert.equal(learned.recall(A, { category: '上衣' }).neckline, 'V領');
  assert.equal(learned.recall(A, { category: '上衣' }).sleeve, '長袖');
});

const it = (category, y1, y2, extra = {}) => ({ category, box: { x1: 0.2, x2: 0.8, y1, y2 }, ...extra });
test('下襬：上衣壓進下身夠多＝外放；剛好接在腰上＝不猜；不同人不互相比', () => {
  const skirt = it('下身', 0.47, 0.66);
  assert.equal(hemOf(it('上衣', 0.25, 0.6), [skirt]), '外放');
  assert.equal(hemOf(it('上衣', 0.25, 0.49), [skirt]), null);
  assert.equal(hemOf(it('上衣', 0.25, 0.6, { figure: 1 }), [{ ...skirt, figure: 0 }]), null);
  assert.equal(hemOf(it('上衣', 0.25, 0.4, { tiedSleeves: true }), []), '外放');
});

test('試穿描述：下襬只在有下身時講；蛋糕裙照長度、蕾絲講', () => {
  const top = { id: 't', category: '上衣', subcategory: '毛衣', colors: [{ name: '黑' }], pattern: '素色', hem: '外放', images: { cutout: 'x' } };
  const cake = { id: 'c', category: '下身', subcategory: '蛋糕裙', colors: [{ name: '淺粉' }], pattern: '蕾絲', length: '短', images: { cutout: 'x' } };
  assert.match(tryOnGarments([top, cake]).find((g) => g.kind === 'top').desc, /untucked/);
  assert.doesNotMatch(tryOnGarments([top])[0].desc, /untucked/);
  const tied = tryOnGarments([{ ...top, tiedSleeves: true, neckline: '平口', material: '針織' }, cake]).find((g) => g.kind === 'top').desc;
  assert.match(tied, /worn untucked over the skirt/);
  assert.ok(tied.length <= 220, '超過會被 server.py 切掉');
  assert.match(describeForTryOn(cake), /tiered ruffle mini skirt with lace trim/);
  assert.match(describeForTryOn({ ...cake, pattern: '格紋', length: '長' }), /tiered ruffle maxi skirt$/);
});
