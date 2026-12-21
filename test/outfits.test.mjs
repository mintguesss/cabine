// 穿搭推薦、旅行打包、偏好學習的規則測試（不需要模型，幾毫秒跑完）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestOutfits, planTrip, buildPrefs, wardrobeGaps, swingOf, laundryDue, planWeek, wishMatches } from '../lib/outfits.js';

const item = (id, category, subcategory, color, extra = {}) => ({
  id, category, subcategory, name: color + subcategory, colors: [{ name: color }], pattern: '素色',
  warmth: 2, formality: 2, seasons: ['春', '夏', '秋', '冬'], styles: ['休閒'], ...extra,
});
const closet = [
  item('t1', '上衣', 'T恤', '白', { warmth: 1, sleeve: '短袖' }),
  item('t2', '上衣', '長袖T恤', '黑', { sleeve: '長袖' }),
  item('t3', '上衣', '毛衣', '駝色', { warmth: 4, seasons: ['秋', '冬'] }),
  item('b1', '下身', '牛仔褲', '牛仔藍', { warmth: 3 }),
  item('b2', '下身', '短褲', '卡其', { warmth: 1, seasons: ['夏'] }),
  item('o1', '外套', '大衣', '炭灰', { warmth: 5, formality: 3, seasons: ['冬'] }),
  item('o2', '外套', '牛仔外套', '牛仔藍', { warmth: 3 }),
  item('s1', '鞋子', '休閒鞋', '白'),
  item('s2', '鞋子', '雨靴', '黑', { warmth: 3 }),
  item('s3', '鞋子', '涼鞋', '駝色', { warmth: 1, seasons: ['夏'] }),
  item('g1', '包包', '草編包', '駝色', { material: '草編', seasons: ['春', '夏'] }),
  item('g2', '包包', '後背包', '黑'),
];
const cats = (o) => o.itemIds.map((id) => closet.find((i) => i.id === id).subcategory);

test('熱天不穿外套和毛衣', () => {
  for (const o of suggestOutfits(closet, { temp: 32, count: 4 })) {
    assert.ok(!cats(o).some((c) => ['大衣', '牛仔外套', '毛衣'].includes(c)), cats(o).join('+'));
  }
});

test('冷天一定有外套，不穿涼鞋', () => {
  for (const o of suggestOutfits(closet, { temp: 5, count: 4 })) {
    assert.ok(cats(o).some((c) => ['大衣', '牛仔外套'].includes(c)), cats(o).join('+'));
    assert.ok(!cats(o).includes('涼鞋'));
  }
});

test('下雨推雨靴、不帶草編包；沒下雨不推雨靴', () => {
  const rainy = suggestOutfits(closet, { temp: 16, rain: true, count: 3 });
  assert.ok(rainy.every((o) => cats(o).includes('雨靴')));
  assert.ok(rainy.every((o) => !cats(o).includes('草編包')));
  const dry = suggestOutfits(closet, { temp: 16, count: 3 });
  assert.ok(dry.every((o) => !cats(o).includes('雨靴')));
});

test('不喜歡的組合不會再出現', () => {
  const [first] = suggestOutfits(closet, { temp: 22, count: 1 });
  const prefs = buildPrefs([{ itemIds: first.itemIds, v: -1 }], []);
  const again = suggestOutfits(closet, { temp: 22, count: 4, prefs });
  const key = (o) => [...o.itemIds].sort().join();
  assert.ok(!again.some((o) => key(o) === key(first)));
});

test('旅行打包：每天都有穿搭，同一件上衣不連穿', () => {
  const days = [20, 18, 21, 19].map((temp, i) => ({ date: `2026-12-0${i + 1}`, temp }));
  const r = planTrip(closet, { days });
  assert.equal(r.days.length, 4);
  r.days.forEach((d, i) => {
    assert.ok(d.itemIds.length >= 2);
    if (i) {
      const top = d.itemIds.find((id) => closet.find((x) => x.id === id).category === '上衣');
      assert.ok(!r.days[i - 1].itemIds.includes(top), `第 ${i + 1} 天連穿 ${top}`);
    }
  });
  assert.ok(r.itemIds.length < closet.length, '應該比整個衣櫃少');
  assert.ok(r.extras.some((x) => x.startsWith('內衣褲')));
});

test('衣櫃缺鞋子時提醒', () => {
  const gaps = wardrobeGaps(closet.filter((i) => i.category !== '鞋子'));
  assert.ok(gaps.some((g) => g.includes('鞋子')));
});

test('休閒襯衫敞開穿，自動配素色內搭', () => {
  const withShirt = [
    ...closet,
    item('h1', '上衣', '古巴領短袖襯衫', '灰綠', { warmth: 1, sleeve: '短袖', pattern: '刺繡', seasons: ['春', '夏'] }),
  ];
  const outs = suggestOutfits(withShirt, { temp: 26, count: 6, anchorId: 'h1' });
  assert.ok(outs.length);
  for (const o of outs) {
    const tops = o.itemIds.map((id) => withShirt.find((i) => i.id === id)).filter((i) => i.category === '上衣');
    assert.equal(tops.length, 2, tops.map((t) => t.subcategory).join('+'));
    assert.equal(tops[0].subcategory, 'T恤'); // 短袖襯衫配短袖、素色的 T 恤，排在襯衫前面（裡層）
    assert.ok(o.reasons.some((r) => r.includes('敞開穿')), o.reasons.join(' / '));
  }
});

test('早晚溫差大：溫暖的天也配一件好穿脫的外套', () => {
  const plain = suggestOutfits(closet, { temp: 25, count: 3 });
  assert.ok(plain.every((o) => !o.itemIds.some((id) => id.startsWith('o'))));
  const swing = suggestOutfits(closet, { temp: 25, range: [14, 26], count: 3 });
  for (const o of swing) {
    assert.ok(o.itemIds.includes('o2'), '要是薄的牛仔外套，不是大衣');
    assert.ok(o.reasons.some((r) => /早晚溫差/.test(r)));
  }
  assert.equal(swingOf([18, 22], { outer: 'no' }), null); // 溫差小
  assert.equal(swingOf([22, 31], { outer: 'no' }), null); // 早晚也不涼
  assert.equal(swingOf([5, 13], { outer: 'yes' }), null); // 本來就要穿外套
});

test('待洗的衣服不會被推薦', () => {
  const wash = closet.map((i) => (i.id === 'b1' ? { ...i, laundry: true } : i));
  const r = suggestOutfits(wash, { temp: 20, count: 4 });
  assert.ok(r.length && r.every((o) => !o.itemIds.includes('b1')));
});

test('同一批不重複同一件上衣；換一批不給一模一樣的組合', () => {
  const first = suggestOutfits(closet, { temp: 20, count: 3 });
  const tops = first.map((o) => o.itemIds.find((id) => id.startsWith('t')));
  assert.equal(new Set(tops).size, tops.length, tops.join(','));
  const key = (o) => o.itemIds.filter((id) => !id.startsWith('g')).sort().join(',');
  const next = suggestOutfits(closet, { temp: 20, count: 3, seed: 1, avoid: first.map((o) => o.itemIds) });
  assert.ok(next.length > 0);
  for (const o of next) assert.ok(!first.some((f) => key(f) === key(o)), '換一批又給了一樣的');
});

test('穿到次數就提醒送洗，洗好後重新算', () => {
  const wears = [{ date: '2026-12-01', itemIds: ['t1', 'b1', 'o2', 's1'] }, { date: '2026-12-03', itemIds: ['t1', 'b1', 'o2', 's1'] }];
  // 預設：上衣、褲子穿 1 次就提醒，外套 3 次（穿了 2 次還沒到），鞋子不提醒
  assert.deepEqual(laundryDue(closet, wears).map((i) => i.id), ['t1', 'b1']);
  const washed = closet.map((i) => (i.id === 't1' ? { ...i, washedAt: '2026-12-03' } : i));
  assert.deepEqual(laundryDue(washed, wears).map((i) => i.id), ['b1']);
  // 自訂：褲子 3 次、外套 2 次
  assert.deepEqual(laundryDue(closet, wears, { 下身: 3, 外套: 2 }).map((i) => i.id), ['t1', 'o2']);
  // 不合理的數字不採用，回到預設
  assert.deepEqual(laundryDue(closet, wears, { 上衣: 0, 外套: 'x' }).map((i) => i.id), ['t1', 'b1']);
});

test('一週穿搭：每天一套，連續兩天不穿同一件上衣，行程決定場合', () => {
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].map((date) => ({ date, temp: 18, occasion: '日常' }));
  const r = planWeek(closet, { days });
  assert.equal(r.days.length, 4);
  const top = (d) => d.itemIds.find((id) => id.startsWith('t'));
  for (let k = 1; k < 4; k++) assert.notEqual(top(r.days[k]), top(r.days[k - 1]), `第 ${k + 1} 天和前一天同一件上衣`);
  assert.ok(r.days.every((d) => d.itemIds.length >= 2));
});

test('想買清單：算出能跟哪些衣服搭、補上哪個缺口', () => {
  const noShoes = closet.filter((i) => i.category !== '鞋子');
  const wish = item('w1', '鞋子', '休閒鞋', '白', { wish: true });
  const r = wishMatches(noShoes, wish, { now: new Date(2026, 9, 10) });
  assert.ok(r.count > 0 && r.outfits.every((o) => o.itemIds.includes('w1')), '每套都要有這雙');
  assert.ok(r.partners.length >= 2 && !r.partners.includes('w1'));
  assert.ok(r.fills.some((g) => g.includes('鞋子')), '應該補上缺鞋子');
  // 夏天的短褲在冬天看：用夏天排
  const shorts = item('w2', '下身', '短褲', '黑', { warmth: 1, seasons: ['夏'], wish: true });
  assert.equal(wishMatches(closet, shorts, { now: new Date(2026, 0, 10) }).season, '夏');
});

test('版型比例：寬鬆上衣配合身褲勝過寬配寬；長版上衣不配短褲', () => {
  const c = [
    item('a', '上衣', 'T恤', '白', { fitType: '寬鬆', length: '長版' }),
    item('n', '下身', '窄管牛仔褲', '黑', { fitType: '合身', length: '長' }),
    item('w', '下身', '寬褲', '黑', { fitType: '寬鬆', length: '長' }),
    item('s', '下身', '短褲', '黑', { fitType: '一般', length: '短' }),
  ];
  const os = suggestOutfits(c, { temp: 24, count: 3 });
  assert.deepEqual(os[0].itemIds.slice().sort(), ['a', 'n']);
  assert.ok(os[0].reasons.some((r) => r.includes('上寬下窄')), os[0].reasons.join('｜'));
  assert.ok(os.at(-1).itemIds.includes('s') || os.length < 3, '長版上衣配短褲排最後');
});

test('品項搭配：帽T 疊牛仔外套，不配西裝外套', () => {
  const c = [
    item('h', '上衣', '帽T', '灰', { warmth: 3 }),
    item('j', '下身', '牛仔褲', '牛仔藍', { warmth: 3 }),
    item('bz', '外套', '西裝外套', '黑', { warmth: 3 }),
    item('dj', '外套', '牛仔外套', '牛仔藍', { warmth: 3 }),
  ];
  const os = suggestOutfits(c, { temp: 12, count: 2 });
  assert.ok(os[0].itemIds.includes('dj'), os[0].itemIds.join('+'));
  assert.ok(os[0].reasons.some((r) => r.includes('帽T 疊牛仔外套')), os[0].reasons.join('｜'));
});

test('選了不要配鞋子、包包、外套：推薦裡就沒有；指定一定要穿的那件照樣在', () => {
  const kinds = (o) => o.itemIds.map((id) => closet.find((i) => i.id === id).category);
  const list = suggestOutfits(closet, { temp: 16, count: 4, skip: ['鞋子', '包包'] });
  assert.ok(list.length);
  for (const o of list) assert.ok(!kinds(o).some((c) => ['鞋子', '包包'].includes(c)), kinds(o).join('+'));
  for (const o of suggestOutfits(closet, { temp: 5, count: 4, skip: ['外套'] })) assert.ok(!kinds(o).includes('外套'));
  for (const o of suggestOutfits(closet, { temp: 16, count: 2, skip: ['鞋子'], anchorId: 's1' })) assert.ok(o.itemIds.includes('s1'));
});
