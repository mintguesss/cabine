import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRules, readAnswer, interpret, toFields } from '../lib/feedback.js';

const top = { id: 't', category: '上衣', name: '黑色露肩上衣', colors: [{ name: '黑', share: 0.8 }, { name: '粉紅', share: 0.1 }] };
const skirt = { id: 's', category: '下身', name: '淺粉蛋糕裙', length: '短' };
const pants = { id: 'p', category: '下身', name: '黑色牛仔褲' };
const dress = { id: 'd', category: '洋裝連身', name: '黑色洋裝' };
const coat = { id: 'c', category: '外套', name: '卡其大衣' };
const get = (text, items) => parseRules(text, items).changes.map((c) => `${c.itemId ?? '-'}.${c.field}=${c.value}`).sort();

test('使用者真的講過的話，規則就聽得懂', () => {
  assert.deepEqual(get('這件是長袖，袖子只是綁在前面', [top]), ['t.sleeve=長袖', 't.tiedSleeves=true']);
  assert.deepEqual(get('感覺裙子太出來 衣服應該蓋住他', [top, skirt]), ['t.hem=外放']);
  assert.deepEqual(get('領口不對 這是接近平口的衣服 配了個肩帶', [top]), ['t.neckline=平口']);
  assert.deepEqual(get('這是淺藍色T恤 不是牛仔襯衫', [top]), ['t.color=淺藍', 't.subcategory=T恤']);
  assert.deepEqual(get('褲子應該要寬一點 然後上衣要紮進去', [top, pants]), ['p.fitType=寬鬆', 't.hem=紮進']);
  assert.deepEqual(get('這是兩件 不是洋裝', [dress]), ['d.split=true']);
  assert.deepEqual(get('衣服上面多了一個LOGO 原本沒有', [top]), ['-.redraw=true']);
  assert.deepEqual(get('外套袖子有裡面衣服的顏色透出來', [top, coat]), ['-.redraw=true']);
});

test('反過來講、只是在指哪一件，不會聽錯', () => {
  assert.deepEqual(get('不要紮進去', [top, skirt]), ['t.hem=外放']);
  assert.deepEqual(get('不是短袖', [top]), []);
  assert.deepEqual(get('黑色那件領口應該是V領', [top, skirt]), ['t.neckline=V領']);
  assert.deepEqual(get('裙子太短了', [top, skirt]), ['s.length=及膝']);
  assert.deepEqual(get('這不是T恤', [top]), []);
  assert.deepEqual(get('這是外套', [top]).filter((x) => x.includes('hem')), []);
});

test('文字模型的回答：沒根據的、不合理的都丟掉', () => {
  const raw = '好的 {"changes":[{"item":1,"neckline":"平口","tiedSleeves":"true","sleeve":"長袖"},{"item":9,"hem":"外放"}],"redraw":false}';
  assert.deepEqual(readAnswer(raw, '胸口那邊應該是平的', [top, skirt]), [{ itemId: 't', field: 'neckline', value: '平口' }]);
  assert.deepEqual(readAnswer('{"changes":[{"item":2,"neckline":"V領"}]}', '領子不對', [top, skirt]), []);
  assert.deepEqual(readAnswer('不是 JSON', 'x', [top]), []);
  assert.deepEqual(readAnswer('{"changes":[{"item":1,"hem":"外放（上衣下襬蓋在裙子、褲子外面）"}]}', '衣襬要在裙子上面', [top, skirt]), [{ itemId: 't', field: 'hem', value: '外放' }]);
  assert.deepEqual(parseRules('手臂那邊應該要全部包起來', [top]).changes, [{ itemId: 't', field: 'sleeve', value: '長袖' }]);
});

test('規則聽懂了就不問模型；模型壞掉也不影響', async () => {
  let n = 0;
  await interpret('應該是長袖', [top], async () => { n++; return '{}'; });
  assert.equal(n, 0);
  const r = await interpret('是長袖，胸口那邊空空的', [top], async () => { throw new Error('忙'); });
  assert.deepEqual(r.changes, [{ itemId: 't', field: 'sleeve', value: '長袖' }]);
});

test('換成要寫的欄位：顏色只換主色、親口講的版型記下來', () => {
  const f = toFields(top, [{ field: 'color', value: '海軍藍' }, { field: 'fitType', value: '寬鬆' }, { field: 'neckline', value: '' }]);
  assert.deepEqual(f.colors.map((c) => c.name), ['海軍藍', '粉紅']);
  assert.deepEqual(f.said, ['fitType']);
  assert.equal(f.neckline, null);
  assert.equal(toFields({ ...top, tiedSleeves: true }, [{ field: 'sleeve', value: '短袖' }]).tiedSleeves, false);
});
