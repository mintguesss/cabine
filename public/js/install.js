// 安裝成 App（PWA）：Chrome／Edge 有安裝事件就直接給按鈕；iPhone 的 Safari 沒有，改成教學；
// 不是 HTTPS 時瀏覽器不讓安裝，直接說明原因。
import { h, icon, toast } from './ui.js';
import { t } from './i18n.js';
import { state } from './state.js';

let deferred = null;
const listeners = new Set();
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // 不要瀏覽器自己跳的小橫幅，改用設定頁的按鈕
  deferred = e;
  listeners.forEach((fn) => fn());
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  toast(t('已安裝，可以從主畫面或應用程式清單打開'));
  listeners.forEach((fn) => fn());
});

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function installPanel() {
  const box = h('div.panel');
  const note = (s) => h('p.note', { style: { margin: 0 } }, s);
  const draw = () => {
    if (isInstalled()) return box.replaceChildren(note(t('已經是 App 模式。')));
    if (deferred) {
      return box.replaceChildren(
        note(t('裝到主畫面或電腦的應用程式清單，像一般 App 一樣全螢幕打開，也能收每日通知。')),
        h('button.btn.primary', { style: { marginTop: '12px' }, onclick: async () => {
          const e = deferred;
          deferred = null;
          await e.prompt();
          draw();
        } }, icon('download', 'i-sm'), t('安裝 Cabine')));
    }
    if (isIOS()) {
      return box.replaceChildren(note(window.isSecureContext
        ? t('用 Safari 打開這頁，點下方的「分享」按鈕，再選「加入主畫面」。之後從主畫面的圖示打開，才能開通知。')
        : t('用 Safari 點「分享」→「加入主畫面」就能放到主畫面；但要收通知，請改用 HTTPS 網址加入（例如 tailscale serve 的網址）。')));
    }
    const httpsUrl = state.status?.httpsUrl;
    if (!window.isSecureContext && httpsUrl) {
      return box.replaceChildren(
        note(t('現在是 http 連線，瀏覽器不讓安裝。用下面的 HTTPS 網址打開，這裡就會出現安裝按鈕（Android 的 Chrome 也可以從選單選「加到主畫面」→「安裝」）。')),
        h('a.btn', { href: httpsUrl + '#/settings', style: { marginTop: '12px' } }, icon('download', 'i-sm'), t('改用 HTTPS 打開')),
        h('p.note', { style: { margin: '8px 0 0', wordBreak: 'break-all' } }, httpsUrl));
    }
    if (!window.isSecureContext) {
      return box.replaceChildren(note(t('瀏覽器只讓 HTTPS 網站安裝成 App。請改用 HTTPS 網址打開（例如 Tailscale 的 tailscale serve、或 Cloudflare Tunnel），這裡就會出現安裝按鈕。')));
    }
    return box.replaceChildren(note(t('如果沒有出現安裝按鈕：打開瀏覽器選單，選「安裝應用程式」或「加到主畫面」。')));
  };
  draw();
  listeners.add(draw);
  return box;
}
