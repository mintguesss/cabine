// 每日穿搭通知（Web Push）：每天設定的時間，依當地天氣和行事曆挑一套，推播到手機。
// 推播走瀏覽器廠商的推播服務（Google FCM、Apple、Mozilla），內容有加密，只有你的手機解得開。
// 需要 HTTPS（或 localhost）：Tailscale 用 `tailscale serve`、或 Cloudflare Tunnel；iPhone 要先「加入主畫面」。
import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';
import * as store from './store.js';
import { suggestOutfits, buildPrefs } from './outfits.js';
import { fetchEvents, occasionForDay } from './calendar.js';
import { t, tr, withLang } from './i18n.js';

const KEY_FILE = path.join(store.DATA_DIR, '.vapid.json');
let keys = null;
function vapid() {
  if (keys) return keys;
  try { keys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')); } catch {
    keys = webpush.generateVAPIDKeys();
    fs.writeFileSync(KEY_FILE, JSON.stringify(keys));
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:cabine@users.noreply.github.com', keys.publicKey, keys.privateKey);
  return keys;
}
export const publicKey = () => vapid().publicKey;

const localDate = (tz, d = new Date()) => d.toLocaleDateString('sv', { timeZone: tz });
const localTime = (tz, d = new Date()) => d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });

/** 某個位置今天的天氣（Open-Meteo，免費、不用金鑰；只送出小數兩位的座標）。 */
export async function todayWeather(lat, lon) {
  if (lat == null || lon == null) return null;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${Number(lat).toFixed(2)}&longitude=${Number(lon).toFixed(2)}`
    + '&daily=apparent_temperature_max,apparent_temperature_min,weather_code,precipitation_probability_max&hourly=apparent_temperature&timezone=auto&forecast_days=1';
  const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  const j = await r.json(), d = j.daily;
  let hi = Math.round(d.apparent_temperature_max[0]), lo = Math.round(d.apparent_temperature_min[0]);
  // 出門的時段（7～22 點）才算，半夜最低溫不算
  const day = (j.hourly?.apparent_temperature || []).slice(7, 23).filter((x) => x != null);
  if (day.length) { hi = Math.round(Math.max(...day)); lo = Math.round(Math.min(...day)); }
  const code = d.weather_code[0];
  const pop = d.precipitation_probability_max?.[0] ?? 0;
  return {
    hi, lo, code, temp: Math.round((hi * 2 + lo) / 3),
    rain: pop >= 50 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95,
    snow: (code >= 71 && code <= 77) || code === 85 || code === 86,
  };
}

/** 今天的行程與場合（設定了行事曆網址才有）。 */
export async function todayPlan(tz) {
  const url = store.getSettings().calendarUrl;
  if (!url) return { events: [], occasion: null };
  const events = await fetchEvents(url, localDate(tz), tz).catch((e) => { console.warn('讀取行事曆失敗：', e.message); return null; });
  return { events: events || [], occasion: events ? occasionForDay(events) : null, error: events ? null : true };
}

/** 組出一則通知：標題是天氣與行程，內文是推薦的那一套。 */
export async function compose(sub) {
  const w = await todayWeather(sub.lat, sub.lon).catch(() => null);
  const plan = await todayPlan(sub.tz);
  const items = store.listOwned();
  const [o] = suggestOutfits(items, {
    temp: w?.temp ?? null, range: w ? [w.lo, w.hi] : null, rain: w?.rain, snow: w?.snow, occasion: plan.occasion || '日常', count: 1,
    prefs: buildPrefs(store.listFeedback(), store.listWears()),
  });
  const names = o ? o.itemIds.map((id) => items.find((i) => i.id === id)).filter((i) => i && i.category !== '內衣').map((i) => tr(i.name)) : [];
  const parts = [];
  if (w) parts.push(t('今天 {lo}～{hi}°C', w));
  if (w?.rain) parts.push(t('會下雨'));
  if (w?.snow) parts.push(t('會下雪'));
  const ev = plan.events.find((e) => e.occasion === plan.occasion) || plan.events[0];
  if (ev) parts.push(ev.title);
  return {
    title: parts.join('・') || t('今天穿什麼'),
    body: names.length ? names.join(' ＋ ') + (w?.rain ? t('，記得帶傘') : '') : t('衣櫃裡的衣服還不夠搭一套'),
    url: '/#/outfits',
    tag: 'daily-outfit',
  };
}

export async function send(sub, payload) {
  vapid();
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), { TTL: 6 * 3600 });
    return true;
  } catch (e) {
    // 404／410：手機取消訂閱或換了瀏覽器，刪掉這筆
    if (e.statusCode === 404 || e.statusCode === 410) await store.removePush(sub.endpoint);
    else console.warn('推播失敗：', e.statusCode || '', e.body || e.message);
    return false;
  }
}

// 每 30 秒檢查一次：到了設定時間、今天還沒送、而且沒有晚超過 1 小時（伺服器關機很久就不補送）
async function tick() {
  for (const sub of store.listPush()) {
    if (!sub.time || !sub.tz) continue;
    const today = localDate(sub.tz);
    if (sub.lastSent === today) continue;
    const now = localTime(sub.tz);
    const [h, m] = sub.time.split(':').map(Number);
    const [nh, nm] = now.split(':').map(Number);
    const late = nh * 60 + nm - (h * 60 + m);
    if (late < 0 || late > 60) continue;
    await store.updatePush(sub.endpoint, { lastSent: today });
    const payload = await withLang(sub.lang, () => store.withProfile(sub.owner, () => compose(sub))).catch((e) => { console.warn('組通知失敗：', e.message); return null; });
    if (payload && (await send(sub, payload))) console.log(`已送出每日穿搭通知（${sub.time}）`);
  }
}

let timer = null;
export function startScheduler() {
  if (timer) return;
  timer = setInterval(() => tick().catch((e) => console.warn(e.message)), 30e3);
  timer.unref();
}
