// 進入點：路由（#/closet、#/add…）、登入、離線狀態、service worker。
import { h, icon, toast } from './ui.js';
import { api, DEMO, profile, switchProfile } from './api.js';
import { state, loadAll, onChange } from './state.js';
import { renderCloset, leaveCloset } from './views/closet.js';
import { renderAdd } from './views/add.js';
import { renderOutfits } from './views/outfits.js';
import { renderJournal } from './views/journal.js';
import { renderSettings } from './views/settings.js';
import { t, translateStatic, lang, setLang } from './i18n.js';

translateStatic();

const viewEl = document.getElementById('view');
const routes = {
  closet: (root) => renderCloset(root),
  add: (root) => renderAdd(root),
  outfits: (root, params) => renderOutfits(root, params),
  journal: (root) => renderJournal(root),
  settings: (root) => renderSettings(root, refreshStatus),
};
let current = null;

function parseHash() {
  const [path, query] = (location.hash.replace(/^#\/?/, '') || 'closet').split('?');
  return { name: routes[path] ? path : 'closet', params: new URLSearchParams(query || '') };
}

function route() {
  if (state.status?.auth === 'login') return renderLogin();
  if (state.status?.auth === 'blocked') return renderBlocked();
  const { name, params } = parseHash();
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === name));
  if (current !== name) { viewEl.style.animation = 'none'; void viewEl.offsetWidth; viewEl.style.animation = ''; window.scrollTo(0, 0); }
  if (name !== 'closet') leaveCloset();
  current = name;
  routes[name](viewEl, params);
}

// 伺服器上的前端更新了：回到這個分頁、而且沒開著面板時自動重新整理
let loadedBuild = null;
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !loadedBuild) return;
  const st = await api.status().catch(() => null);
  if (st?.build && st.build !== loadedBuild && !document.querySelector('.sheet')) location.reload();
});

async function refreshStatus() {
  try {
    state.status = await api.status();
    loadedBuild ||= state.status.build || null;
    // 這支手機記得的人已經被刪掉了：回到第一個人
    if (state.status.profiles && profile() && state.status.profile !== profile()) { switchProfile(''); return; }
  } catch (e) {
    if (e.code === 'offline') { state.offline = true; return; }
    throw e;
  }
  const pill = document.getElementById('engine-pill');
  const eng = state.status.engine;
  // 用哪個引擎在設定頁看；頂欄只在試用版、或沒有引擎可用時提醒
  pill.hidden = eng === 'local' || eng === 'claude';
  pill.replaceChildren(h('span.dot'), h('span', eng === 'demo' ? '試用版' : '無引擎'));
  if (!eng) pill.querySelector('.dot').style.background = 'var(--warn)';
}

function renderLogin() {
  document.querySelector('.tabbar').classList.add('hide');
  const pw = h('input.input', { type: 'password', placeholder: '密碼', autocomplete: 'current-password', required: true });
  const err = h('p.note', { style: { color: 'var(--danger)' } });
  viewEl.replaceChildren(h('div.login', h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try {
        await api.login(pw.value);
        await refreshStatus();
        document.querySelector('.tabbar').classList.remove('hide');
        await loadAll(); route();
      } catch (ex) { err.textContent = t(ex.message); }
    },
  },
  h('img.login-logo', { src: 'icons/icon.svg', alt: '', width: 64, height: 64 }),
  h('h1.display.login-mark', 'Cabine'),
  h('p.lede', { style: { margin: '6px auto 26px' } }, '這是私人衣櫃，請輸入密碼'),
  pw, h('button.btn.btn-block', { style: { marginTop: '12px' } }, icon('lock', 'i-sm'), '進入'), err)));
  pw.focus();
}

function renderBlocked() {
  document.querySelector('.tabbar').classList.add('hide');
  viewEl.replaceChildren(h('div.login', h('div',
    h('h1.display-zh', '尚未開放外部連線'),
    h('p.lede', '伺服器還沒有設定密碼。請在電腦的 .env 加上 APP_PASSWORD=你的密碼，重新啟動後再連線。'))));
}

// 往下捲時頂欄加上細線
window.addEventListener('scroll', () => document.querySelector('.topbar').classList.toggle('scrolled', scrollY > 8), { passive: true });
window.addEventListener('hashchange', () => { document.getElementById('sheet-root').replaceChildren(); route(); });
window.addEventListener('need-login', async () => { await refreshStatus(); route(); });
window.addEventListener('online', () => { document.getElementById('offline-pill').hidden = true; loadAll().catch(() => {}); });
window.addEventListener('offline', () => { document.getElementById('offline-pill').hidden = false; });
onChange(() => {
  document.getElementById('offline-pill').hidden = !state.offline;
  // 資料變動時重畫衣櫃、日誌（新增流程與穿搭頁自己管理畫面）
  if (['closet', 'journal'].includes(current)) route();
});

// 用 http 直連（例如 100.x.x.x:3187）時瀏覽器不讓安裝成 App：上方一條提示，連到 tailscale serve 的 HTTPS 網址
function httpsBar() {
  const url = state.status?.httpsUrl;
  if (DEMO || window.isSecureContext || !url || sessionStorage.getItem('https-bar-closed')) return;
  const bar = h('div.demo-bar',
    h('span', '現在是 http 連線，手機不能安裝成 App、也收不到通知。改用 HTTPS 網址打開就可以。'),
    h('span.demo-bar-actions',
      h('a.btn-link', { href: url + location.hash }, '改用 HTTPS 打開'),
      h('button.btn-link', { onclick: () => { sessionStorage.setItem('https-bar-closed', '1'); bar.remove(); } }, '關閉'),
    ));
  document.querySelector('.topbar').after(bar);
}

// 線上試用版：上方一條說明，可以把示範衣櫃還原
function demoBar() {
  const bar = h('div.demo-bar',
    h('span', '線上試用版：示範衣櫃，改動只存在這個瀏覽器。新增頁有辨識展示，收藏的穿搭有試穿結果；要用自己的照片，請安裝在自己的電腦。'),
    h('span.demo-bar-actions',
      h('button.btn-link', { onclick: async () => { (await import('./demo.js')).resetDemo(); await loadAll(); route(); toast('已還原示範衣櫃'); } }, '還原'),
      h('a.btn-link', { href: 'https://github.com/mintguesss/cabine', target: '_blank', rel: 'noopener' }, '安裝 Cabine'),
      h('a.btn-link', { href: 'https://github.com/mintguesss/cabine/blob/main/docs/CREDITS.md', target: '_blank', rel: 'noopener' }, '照片來源'),
    ));
  document.querySelector('.topbar').after(bar);
  // 第一次來的人不會想到去設定頁換語言：頂欄直接放切換
  const other = lang === 'zh' ? ['en', 'EN'] : ['zh', '中文'];
  document.querySelector('.topbar-right').prepend(h('button.engine-pill.lang-pill', {
    onclick: () => setLang(other[0]), 'aria-label': lang === 'zh' ? 'Switch to English' : '切換成繁體中文', lang: other[0] === 'zh' ? 'zh-Hant' : 'en',
  }, icon('languages', 'i-sm'), other[1]));
}

(async () => {
  if (DEMO) demoBar();
  try {
    await refreshStatus();
    if (state.status?.auth === 'ok' || state.offline) await loadAll();
  } catch (e) {
    toast(e.message, { error: true });
  }
  route();
  httpsBar();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
