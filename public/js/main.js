// 進入點：路由（#/closet、#/add…）、登入、離線狀態、service worker。
import { h, icon, toast } from './ui.js';
import { api, DEMO, profile, switchProfile } from './api.js';
import { state, loadAll, onChange } from './state.js';
import { renderCloset } from './views/closet.js';
import { renderAdd } from './views/add.js';
import { renderOutfits } from './views/outfits.js';
import { renderJournal } from './views/journal.js';
import { renderSettings } from './views/settings.js';
import { t, translateStatic } from './i18n.js';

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
  pill.replaceChildren(h('span.dot'), h('span', eng === 'demo' ? '試用版' : eng === 'claude' ? 'Claude' : eng === 'local' ? (Object.values(state.status.engines.local.devices || {}).includes('dml') ? '本機・GPU' : '本機') : '無引擎'));
  if (!eng) pill.querySelector('.dot').style.background = 'var(--warn)';
}

function renderLogin() {
  document.querySelector('.tabbar').classList.add('hide');
  const pw = h('input.input', { type: 'password', placeholder: '密碼', autocomplete: 'current-password', required: true });
  const err = h('p.note', { style: { color: 'var(--accent)' } });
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
  h('div.wm-logo', { style: { margin: '0 auto 14px', width: '52px', height: '52px', borderRadius: '16px', fontSize: '26px' } }, 'C'),
  h('h1.display', 'Cabine'),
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

// 線上試用版：上方一條說明，可以把示範衣櫃還原
function demoBar() {
  const bar = h('div.demo-bar',
    h('span', '線上試用版：示範衣櫃，改動只存在這個瀏覽器。拍照辨識、AI 整理和試穿要安裝在自己的電腦。'),
    h('span.demo-bar-actions',
      h('button.btn-link', { onclick: async () => { (await import('./demo.js')).resetDemo(); await loadAll(); route(); toast('已還原示範衣櫃'); } }, '還原'),
      h('a.btn-link', { href: 'https://github.com/mintguesss/cabine', target: '_blank', rel: 'noopener' }, '安裝 Cabine'),
      h('a.btn-link', { href: 'https://github.com/mintguesss/cabine/blob/main/docs/CREDITS.md', target: '_blank', rel: 'noopener' }, '照片來源'),
    ));
  document.querySelector('.topbar').after(bar);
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
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
