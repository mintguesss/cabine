// 行事曆：讀 iCal（.ics）網址（Google 日曆「iCal 格式的私人網址」、Apple iCloud 公開日曆、Outlook 都有），
// 找出今天的行程，用標題判斷場合（開會 → 上班、婚禮 → 正式場合…），穿搭推薦和每日通知就會跟著行程。
// 網址只存在這台伺服器的 data/closet.json，用和商品連結一樣的安全抓取（不連內網、限制大小）。
import { safeFetch } from './product.js';

// 標題關鍵字 → 場合（排越前面越優先：同一天有婚禮又有健身，穿搭照婚禮）
const RULES = [
  ['正式場合', /婚禮|婚宴|喜宴|典禮|頒獎|晚宴|畢業|wedding|ceremony|gala|graduation|black tie/i],
  ['上班', /面試|會議|開會|簡報|上班|客戶|提案|出差|研討會|interview|meeting|office|client|presentation|conference|work/i],
  ['約會', /約會|晚餐|餐廳|看電影|紀念日|date|dinner|anniversary|movie/i],
  ['聚會', /聚會|派對|生日|同學會|聚餐|party|birthday|reunion|drinks/i],
  ['運動', /健身|跑步|瑜珈|瑜伽|游泳|球|登山|騎車|gym|run|yoga|swim|hike|workout|tennis|climb/i],
  ['旅行', /旅行|旅遊|飛機|航班|機場|trip|flight|travel|vacation/i],
];

export function occasionOf(title = '') {
  return RULES.find(([, re]) => re.test(title))?.[0] || null;
}

// iCal 一行太長會折成好幾行（下一行開頭是空白）：先接回來
const unfold = (s) => s.replace(/\r?\n[ \t]/g, '');
const unescape = (s) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');

/** DTSTART 轉成當地日期字串 YYYY-MM-DD（全天行程是 VALUE=DATE:20261207；有時間的可能是 UTC 的 ...Z） */
function dateOf(line, tz) {
  const v = line.slice(line.lastIndexOf(':') + 1).trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v);
  if (!m) return null;
  if (!m[4] || !m[7]) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return d.toLocaleDateString('sv', tz ? { timeZone: tz } : {});
}

/** 解析 .ics 文字，回傳某一天的行程 [{ title, occasion }]（重複行程 RRULE 只認單次與每週，夠用就好）。 */
export function eventsOn(ics, date, tz) {
  const out = [];
  const target = new Date(date + 'T12:00:00Z');
  for (const block of unfold(ics).split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const lines = body.split(/\r?\n/);
    const start = lines.find((l) => l.startsWith('DTSTART'));
    const title = unescape(lines.find((l) => l.startsWith('SUMMARY'))?.replace(/^SUMMARY[^:]*:/, '') || '');
    if (!start || /STATUS:CANCELLED/.test(body)) continue;
    const d = dateOf(start, tz);
    if (!d) continue;
    let hit = d === date;
    // 每週重複的行程（例如每週三健身）
    const rule = lines.find((l) => l.startsWith('RRULE'));
    if (!hit && rule && /FREQ=WEEKLY/.test(rule) && d < date) {
      const until = /UNTIL=(\d{8})/.exec(rule)?.[1];
      const untilOk = !until || `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` >= date;
      const days = Math.round((target - new Date(d + 'T12:00:00Z')) / 864e5);
      const interval = Number(/INTERVAL=(\d+)/.exec(rule)?.[1] || 1);
      hit = untilOk && days % (7 * interval) === 0 && !/BYDAY=/.test(rule);
    }
    if (hit) out.push({ title: title.slice(0, 80), occasion: occasionOf(title) });
  }
  return out;
}

const PRIORITY = RULES.map(([o]) => o);
/** 一天裡最「需要打扮」的場合；沒有可判斷的行程就是 null。 */
export function occasionForDay(events) {
  const found = events.map((e) => e.occasion).filter(Boolean);
  return found.sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b))[0] || null;
}

const cache = new Map();
/** 抓行事曆（10 分鐘內重用），回傳某天的行程。網址不通時回傳 null。 */
export async function fetchEvents(url, date, tz) {
  if (!url) return null;
  const u = url.trim().replace(/^webcal:\/\//i, 'https://');
  let hit = cache.get(u);
  if (!hit || Date.now() - hit.at > 10 * 60e3) {
    const r = await safeFetch(u, { accept: 'text/calendar,*/*', maxBytes: 8 * 1024 * 1024 });
    const text = r.buf.toString('utf8');
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('這個網址不是 iCal 行事曆（.ics）');
    hit = { text, at: Date.now() };
    cache.set(u, hit);
  }
  return eventsOn(hit.text, date, tz);
}
