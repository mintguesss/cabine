// 尺寸表解析與建議尺寸（純函式，瀏覽器和伺服器共用）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSizeTable, parseSizeText, recommendSize, sizeChartText, parseRange } from '../public/js/sizes.js';

test('範圍與數字', () => {
  assert.deepEqual(parseRange('96cm'), [96, 96]);
  assert.deepEqual(parseRange('85～91'), [85, 91]);
  assert.deepEqual(parseRange('10', true), [25.4, 25.4]);
  assert.equal(parseRange('—'), null);
});

test('衣服尺寸表：尺寸在第一欄', () => {
  const c = parseSizeText('尺寸\t胸寬\t衣長\t肩寬\nS\t50\t68\t44\nM\t53\t70\t46\nL\t56\t72\t48');
  assert.equal(c.kind, 'garment');
  assert.deepEqual(c.cols, ['chest', 'length', 'shoulder']);
  assert.equal(c.rows.length, 3);
  assert.deepEqual(c.rows[1], { size: 'M', v: { chest: [53, 53], length: [70, 70], shoulder: [46, 46] } });
});

test('尺寸在第一列的表格會轉過來；範圍＝身體尺寸表', () => {
  const c = parseSizeTable([['', 'S', 'M', 'L'], ['胸圍', '80-88', '88-96', '96-104'], ['身高', '155-165', '165-175', '175-185']]);
  assert.equal(c.kind, 'body');
  assert.deepEqual(c.rows.map((r) => r.size), ['S', 'M', 'L']);
  assert.deepEqual(c.rows[2].v.chest, [96, 104]);
});

test('不是尺寸表就回傳 null', () => {
  assert.equal(parseSizeText('商品名稱 價格\n上衣 590'), null);
  assert.equal(parseSizeText(''), null);
});

test('建議尺寸：平量胸寬乘 2，依想要的感覺挑', () => {
  const c = parseSizeText('尺寸 胸寬 肩寬\nS 50 44\nM 53 46\nL 56 48\nXL 60 50');
  const body = { chest: 92, shoulder: 45 };
  const r = recommendSize(c, body, { category: '上衣' });
  assert.equal(r.best, 'M'); // 106 − 92 = 14，標準
  assert.equal(r.sizes.find((s) => s.size === 'S').verdict, '剛好'); // 100 − 92 = 8 剛好在標準下緣
  assert.equal(r.sizes.find((s) => s.size === 'L').fit, 'loose');
  assert.equal(r.sizes.find((s) => s.size === 'XL').fit, 'oversized');
  assert.equal(recommendSize(c, { ...body, fit: 'loose' }, { category: '上衣' }).best, 'XL'); // 鬆份 28，最接近寬鬆的中間
  assert.equal(recommendSize(c, { ...body, fit: 'tight' }, { category: '上衣' }).best, 'S');
});

test('建議尺寸：身體尺寸表看落在哪個範圍', () => {
  const c = parseSizeText('尺寸 胸圍 身高\nS 80-88 155-165\nM 88-96 165-175\nL 96-104 175-185');
  const r = recommendSize(c, { chest: 98, height: 178 }, { category: '上衣' });
  assert.equal(r.best, 'L');
  assert.equal(r.sizes.find((s) => s.size === 'S').verdict, '太小');
});

test('建議尺寸：褲子看腰圍、鞋子看腳長；缺數據時說缺什麼', () => {
  const pants = parseSizeText('尺寸 腰圍 臀圍\n28 72 94\n30 77 99\n32 82 104');
  assert.equal(recommendSize(pants, { waist: 76, hip: 92 }, { category: '下身' }).best, '30');
  const shoes = parseSizeText('尺寸 腳長\n25 25\n25.5 25.5\n26 26\n26.5 26.5');
  assert.equal(recommendSize(shoes, { foot: 25.2 }, { category: '鞋子' }).best, '26');
  const r = recommendSize(pants, { height: 170 }, { category: '下身' });
  assert.equal(r.best, null);
  assert.deepEqual(r.missing.sort(), ['hip', 'waist']);
});

test('尺寸表可以轉回文字再解析', () => {
  const c = parseSizeText('尺寸\t胸圍\t衣長\nM\t88-96\t70');
  assert.deepEqual(parseSizeText(sizeChartText(c)), c);
});

test('商品頁 HTML 裡的尺寸表', async () => {
  const { findSizeChart } = await import('../lib/product.js');
  const html = `<div><table><tr><td>運費</td><td>60</td></tr></table>
    <table class="size"><thead><tr><th>尺寸</th><th>胸寬<br>(cm)</th><th>衣長</th></tr></thead>
    <tbody><tr><td>S</td><td>50</td><td>68</td></tr><tr><td>M</td><td>53&nbsp;</td><td>70</td></tr></tbody></table></div>`;
  const c = findSizeChart(html);
  assert.deepEqual(c.cols, ['chest', 'length']);
  assert.deepEqual(c.rows.map((r) => r.size), ['S', 'M']);
  assert.equal(findSizeChart('<p>沒有表格</p>'), null);
});
