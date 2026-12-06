// 每日穿搭通知：設定頁的面板。訂閱後伺服器每天在設定的時間推播一套（依天氣與行事曆）。
import { h, icon, toast } from './ui.js';
import { api } from './api.js';
import { state } from './state.js';
import { t, lang } from './i18n.js';

const TIME_KEY = 'cabine-push-time';
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// service worker 沒註冊成功時 ready 會一直等：最多等 4 秒
const registration = () => Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))]);

async function currentSub() {
  const reg = await registration();
  if (!reg) throw new Error('no-sw');
  return reg.pushManager.getSubscription();
}

async function subscribe(time) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(t('通知權限被拒絕：請到瀏覽器或系統設定允許通知'));
  const reg = await registration();
  if (!reg) throw new Error(t('背景服務（service worker）沒有啟動，請重新整理頁面再試'));
  const { publicKey } = await api.pushKey();
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  // 天氣用穿搭頁存的位置（只送小數兩位的座標）
  let w = null;
  try { w = JSON.parse(localStorage.getItem('closet-weather')); } catch { /* 沒有就算了 */ }
  await api.pushSubscribe({
    subscription: sub.toJSON(), time, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    lat: w?.lat ?? null, lon: w?.lon ?? null, lang,
  });
  return sub;
}

export function notifyPanel(rerender) {
  const box = h('div.panel', h('p.note', { style: { margin: 0 } }, t('讀取中…')));
  const time = localStorage.getItem(TIME_KEY) || '07:30';

  (async () => {
    // 推播只能在 HTTPS（或 localhost）下使用
    if (!window.isSecureContext || !supported()) {
      box.replaceChildren(h('p.note', { style: { margin: 0 } },
        !window.isSecureContext
          ? t('通知需要用 HTTPS 開啟這個網站（例如 Tailscale 的 tailscale serve、或 Cloudflare Tunnel）。iPhone 還要先「加入主畫面」，從主畫面打開。')
          : t('這個瀏覽器不支援網頁推播通知。iPhone 請先「加入主畫面」，從主畫面打開再設定。')));
      return;
    }
    let sub = null;
    try { sub = await currentSub(); } catch {
      box.replaceChildren(h('p.note', { style: { margin: 0 } }, t('背景服務（service worker）沒有啟動，請重新整理頁面再試')));
      return;
    }
    if (Notification.permission === 'denied') {
      box.replaceChildren(h('p.note', { style: { margin: 0 } }, t('通知權限被拒絕：請到瀏覽器或系統設定允許通知')));
      return;
    }
    const timeIn = h('input.input', { type: 'time', value: time, style: { maxWidth: '140px' } });
    const on = async () => {
      try {
        localStorage.setItem(TIME_KEY, timeIn.value || '07:30');
        await subscribe(timeIn.value || '07:30');
        toast(t('已開啟：每天 {time} 推播今天的穿搭', { time: timeIn.value }));
        rerender();
      } catch (e) { toast(e.message, { error: true }); }
    };
    box.replaceChildren(
      h('div.kv', h('span', t('每天幾點')), timeIn),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' } },
        h('button.btn.btn-sm' + (sub ? '' : '.btn-accent'), { onclick: on }, icon('bell', 'i-sm'), sub ? t('更新時間') : t('開啟每日通知')),
        sub && h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
          try { await api.pushTest(sub.endpoint); toast(t('已送出一則測試通知')); } catch (e) { toast(e.message, { error: true }); }
        } }, t('送一則試試')),
        sub && h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
          await api.pushUnsubscribe(sub.endpoint).catch(() => {});
          await sub.unsubscribe().catch(() => {});
          toast(t('已關閉每日通知')); rerender();
        } }, icon('bell-off', 'i-sm'), t('關閉')),
      ),
      h('p.note', t('依今天的天氣（穿搭頁設定的位置）和行事曆挑一套。通知內容經過加密，透過瀏覽器的推播服務送到這支裝置。')),
    );
  })();
  return box;
}

/** 行事曆網址：讀今天的行程來決定場合 */
export function calendarPanel(refreshStatus, rerender) {
  const cur = state.status?.calendar || '';
  const input = h('input.input', { type: 'url', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', value: cur, autocomplete: 'off' });
  const save = async (v) => {
    try { await api.settings({ calendarUrl: v }); await refreshStatus(); toast(v ? t('已連結行事曆') : t('已取消連結行事曆')); rerender(); }
    catch (e) { toast(e.message, { error: true }); }
  };
  return h('div.panel',
    h('div.link-form', { style: { marginTop: 0 } }, input, h('button.btn', { onclick: () => save(input.value.trim()) }, icon('check', 'i-sm'))),
    cur && h('button.btn.btn-ghost.btn-sm', { style: { marginTop: '10px' }, onclick: () => save('') }, t('取消連結')),
    h('p.note', t('貼上行事曆的 iCal 網址（Google 日曆：設定 → 日曆 → 「iCal 格式的私人網址」）。有面試、婚禮、健身這類行程時，穿搭推薦和通知會自動換成適合的場合。網址只存在你的伺服器。')),
  );
}
