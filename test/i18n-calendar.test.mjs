// 翻譯引擎、行事曆解析、內網位址判斷。
import test from 'node:test';
import assert from 'node:assert/strict';
import { withLang, tr, t } from '../lib/i18n.js';
import { eventsOn, occasionForDay } from '../lib/calendar.js';
import { isPrivateIp } from '../lib/product.js';

test('英文：衣物名稱拆字翻譯', () => withLang('en', () => {
  assert.equal(tr('炭灰千鳥格西裝外套'), 'Charcoal houndstooth blazer');
  assert.equal(tr('黑色雨靴'), 'Black rain boots');
  assert.equal(tr('我的寶貝外套'), '我的寶貝外套'); // 自己取的名字保留
}));

test('英文：有變數的句子', () => withLang('en', () => {
  assert.equal(tr('穿了 3 次'), 'Worn 3×');
  assert.equal(tr('12°C 有點冷，加上皮衣外套'), '12°C, a bit chilly: add the leather jacket');
  assert.equal(t('衣櫃裡已經有很像的「{name}」，是同一件嗎？', { name: '白色T恤' }), 'Looks like your "White t-shirt". Same piece?');
}));

test('中文：原樣回傳、只填變數', () => withLang('zh', () => {
  assert.equal(tr('炭灰千鳥格西裝外套'), '炭灰千鳥格西裝外套');
  assert.equal(t('帶 {n} 件就夠了', { n: 7 }), '帶 7 件就夠了');
}));

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261207', 'SUMMARY:朋友婚禮', 'END:VEVENT',
  'BEGIN:VEVENT', 'DTSTART:20261207T010000Z', 'SUMMARY:Team meet', ' ing with client', 'END:VEVENT',
  'BEGIN:VEVENT', 'DTSTART;TZID=Asia/Taipei:20261116T190000', 'RRULE:FREQ=WEEKLY', 'SUMMARY:健身', 'END:VEVENT',
  'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261208', 'SUMMARY:看電影', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('行事曆：今天的行程與場合', () => {
  const ev = eventsOn(ICS, '2026-12-07', 'Asia/Taipei');
  assert.deepEqual(ev.map((e) => e.title), ['朋友婚禮', 'Team meeting with client', '健身']);
  assert.equal(occasionForDay(ev), '正式場合');
  assert.equal(occasionForDay(eventsOn(ICS, '2026-12-08', 'Asia/Taipei')), '約會');
});

test('內網位址判斷', () => {
  for (const ip of ['127.0.0.1', '192.168.1.5', '10.0.0.1', '172.20.1.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:192.168.0.1']) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2001:4860:4860::8888']) assert.ok(!isPrivateIp(ip), ip);
});
