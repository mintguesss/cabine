// 設定：辨識引擎（本機／Claude）、AI 整理、試穿用的全身照、天氣位置、外觀、登出。
import { h, icon, toast, confirmSheet, sheet } from '../ui.js';
import { api, restoreBackup, profile, switchProfile } from '../api.js';
import { state } from '../state.js';
import { searchCity, useCity, useLocation } from './outfits.js';
import { bodyPhotoPanel } from '../tryon.js';
import { notifyPanel, calendarPanel } from '../notify.js';
import { installPanel } from '../install.js';
import { LANGS, lang, setLang } from '../i18n.js';

export function renderSettings(root, refreshStatus) {
  const st = state.status;
  const eng = st?.engines || {};
  const cur = st?.engine;
  const devices = eng.local?.devices ? Object.values(eng.local.devices) : [];
  const gpu = devices.includes('dml');

  const option = (key, iconName, title, sub, available) => h('button.option', {
    role: 'radio', 'aria-checked': String(cur === key), disabled: !available,
    onclick: async () => {
      try { await api.settings({ engine: key }); await refreshStatus(); renderSettings(root, refreshStatus); toast(`已改用${title}`); }
      catch (e) { toast(e.message, { error: true }); }
    },
  }, h('span.opt-icon', icon(iconName)), h('div', h('div.opt-title', title), h('div.opt-sub', sub)), h('span.radio'));

  const usage = eng.claude?.usage;
  const theme = localStorage.getItem('theme') || 'auto';
  const w = (() => { try { return JSON.parse(localStorage.getItem('closet-weather')); } catch { return null; } })();

  const cityIn = h('input.input', { placeholder: '輸入城市，例如 台北、台中', value: w?.place && w.place !== '目前位置' ? w.place : '' });
  const cityResults = h('div.chips.wrap', { style: { marginTop: '8px' } });
  const searchBtn = h('button.btn.btn-sm', { onclick: async () => {
    const q = cityIn.value.trim(); if (!q) return;
    try {
      const list = await searchCity(q);
      cityResults.replaceChildren(...(list.length ? list.map((c) => h('button.chip.chip-sm', { onclick: async () => {
        try { const nw = await useCity(c); toast(`${c.name}：體感 ${nw.temp}°C`); renderSettings(root, refreshStatus); } catch (e) { toast(e.message, { error: true }); }
      } }, c.name)) : [h('span.note', '找不到這個地方')]));
    } catch { toast('查詢失敗', { error: true }); }
  } }, icon('search', 'i-sm'), '搜尋');

  const demo = !!st?.demo; // 線上試用版沒有伺服器：辨識、整理、通知、行事曆都不顯示
  root.replaceChildren(...[
    h('section.page-head', h('h1.display', '設定')),

    !demo && h('h2.section-title', '辨識引擎'),
    !demo && h('div.settings-list', { role: 'radiogroup' },
      option('local', 'cpu', '本機免費模型', eng.local?.available
        ? `在這台電腦上執行，不花錢、照片不外傳${gpu ? '・使用顯示卡加速' : '・使用 CPU'}`
        : (eng.local?.note || '這台伺服器沒有本機模型'), eng.local?.available),
      option('claude', 'zap', 'Claude Haiku 5.5', eng.claude?.available
        ? '雲端辨識，屬性描述更細、能校正光線；每張約 US$0.001～0.002'
        : '尚未設定 API 金鑰（.env 的 ANTHROPIC_API_KEY）', eng.claude?.available),
    ),
    usage && h('div.panel', { style: { marginTop: '14px' } },
      h('h4', 'Claude 用量'),
      h('div.kv', h('span', '模型'), h('span', usage.model)),
      h('div.kv', h('span', '呼叫次數'), h('span', usage.calls)),
      h('div.kv', h('span', '累計花費（估計）'), h('span', `US$ ${usage.usd.toFixed(4)}`)),
      usage.budget && h('div.kv', h('span', '花費上限'), h('span', `US$ ${usage.budget}`)),
    ),
    !demo && h('p.note', '兩種引擎的去背、量色都在伺服器上做。本機模型需要約 3GB 模型檔；只用 Claude 時，伺服器可以放在沒有顯示卡的雲端主機。'),

    !demo && h('h2.section-title', 'AI 整理成商品圖'),
    !demo && flattenPanel(st, root, refreshStatus),

    st?.tryon?.available && h('h2.section-title', '虛擬試穿'),
    st?.tryon?.available && bodyPhotoPanel(() => renderSettings(root, refreshStatus)),
    st?.tryon?.available && h('div.panel', { style: { marginTop: '14px' } },
      h('div.field-label', '試穿品質'),
      h('div.seg', [[1, '快速'], [3, '精選']].map(([n, l]) => h('button', { 'aria-pressed': String((st.tryon.candidates || 1) === n), onclick: async () => {
        try { await api.settings({ tryonCandidates: n }); await refreshStatus(); renderSettings(root, refreshStatus); } catch (e) { toast(e.message, { error: true }); }
      } }, l))),
      h('p.note', '精選會用不同的隨機種子畫 3 張，自動挑和衣服最像的一張，比較不會畫錯，但要等大約 3 倍的時間。'),
    ),

    h('h2.section-title', '天氣位置'),
    h('div.panel',
      w ? h('div.kv', h('span', '目前設定'), h('span', `${w.place}・體感 ${w.temp}°C`)) : h('p.note', { style: { marginTop: 0 } }, '還沒設定：穿搭推薦會用你手動調整的溫度。'),
      h('div.link-form', cityIn, searchBtn),
      cityResults,
      h('button.btn.btn-ghost.btn-sm', { style: { marginTop: '12px' }, onclick: async () => {
        try { const nw = await useLocation(); toast(`體感 ${nw.temp}°C`); renderSettings(root, refreshStatus); } catch (err) { toast(err.message, { error: true }); }
      } }, icon('map-pin', 'i-sm'), '使用目前位置'),
      h('p.note', '天氣來自 Open-Meteo（免費、免註冊），由你的瀏覽器直接查詢，只送出大約的座標。'),
    ),

    h('h2.section-title', '安裝成 App'),
    installPanel(),

    !demo && h('h2.section-title', '每日穿搭通知'),
    !demo && notifyPanel(() => renderSettings(root, refreshStatus)),

    !demo && h('h2.section-title', '行事曆'),
    !demo && calendarPanel(refreshStatus, () => renderSettings(root, refreshStatus)),

    h('h2.section-title', '外觀'),
    h('div.seg', [['auto', '跟隨系統'], ['light', '淺色'], ['dark', '深色']].map(([k, l]) => h('button', {
      'aria-pressed': String(theme === k),
      onclick: () => { localStorage.setItem('theme', k); document.documentElement.dataset.theme = k; renderSettings(root, refreshStatus); },
    }, l))),

    h('h2.section-title', '語言', ' · Language'),
    h('div.seg', LANGS.map(([k, l]) => h('button', { 'aria-pressed': String(lang === k), onclick: () => { if (k !== lang) setLang(k); } }, l))),

    h('h2.section-title', '洗衣'),
    h('div.panel',
      h('div.kv', h('span', '穿幾次提醒送洗'), h('span', h('button.chip.chip-sm', { 'aria-pressed': String(st?.laundryRemind !== false), onclick: async () => {
        try { await api.settings({ laundryRemind: st?.laundryRemind === false }); await refreshStatus(); renderSettings(root, refreshStatus); } catch (e) { toast(e.message, { error: true }); }
      } }, st?.laundryRemind === false ? '關' : '開'))),
      h('p.note', '記錄今天的穿搭時，上衣穿 2 次、褲子 3 次（牛仔褲 5 次）、外套 8 次會問要不要標成待洗。洗好後在衣物頁把待洗關掉，次數就重新算。'),
    ),

    !demo && st?.profiles && h('h2.section-title', '家人共用'),
    !demo && st?.profiles && profilesPanel(st, root, refreshStatus),

    !demo && h('h2.section-title', 'iPhone 捷徑'),
    !demo && h('div.panel',
      h('div.kv', h('span', '網址'), h('span', { style: { wordBreak: 'break-all', userSelect: 'all' } }, location.origin + '/api/inbox')),
      st?.profile && h('div.kv', h('span', '個人代碼（x-profile）'), h('span', { style: { userSelect: 'all' } }, st.profile)),
      h('p.note', 'iPhone 不能直接「分享」到網頁 App：做一個捷徑把照片傳到這個網址，再打開「新增」就會看到。'),
      h('a.btn.btn-ghost.btn-block.btn-sm', { href: 'https://github.com/mintguesss/cabine/blob/main/docs/ios-shortcut.md', target: '_blank', rel: 'noopener', style: { marginTop: '10px' } }, icon('link', 'i-sm'), '捷徑設定步驟'),
    ),

    h('h2.section-title', '帳號與資料'),
    h('div.panel',
      h('div.kv', h('span', '衣物'), h('span', `${state.items.length} 件`)),
      h('div.kv', h('span', '收藏穿搭'), h('span', `${state.outfits.length} 套`)),
      h('div.kv', h('span', '資料存放'), h('span', demo ? '這個瀏覽器（線上試用版）' : '伺服器 data/ 資料夾（手機保留離線副本）')),
      !demo && h('div.kv', h('span', '登入保護'), h('span', st?.passwordSet ? '已啟用' : '未設定（只允許本機與區網）')),
    ),
    !demo && backupPanel(),
    st?.passwordSet && h('button.btn.btn-ghost.btn-block', { style: { marginTop: '14px' }, onclick: async () => {
      await api.logout().catch(() => {}); location.reload();
    } }, icon('lock', 'i-sm'), '登出'),
  ].filter(Boolean));
}

function flattenPanel(st, root, refreshStatus) {
  const fl = st?.flatten;
  if (!fl?.available) {
    return h('div.panel', h('p.note', { style: { marginTop: 0 } }, '這台伺服器沒有安裝 AI 整理模型（FLUX.2 klein）。安裝方式見 README。衣物仍會用去背圖顯示。'));
  }
  const missing = state.items.filter((i) => !i.images?.flat && i.flatStatus !== 'pending').length;
  return h('div.panel',
    h('div.kv', h('span', '新增衣物時自動整理'), h('span', h('button.chip.chip-sm', { 'aria-pressed': String(fl.auto), onclick: async () => {
      try { await api.settings({ autoFlatten: !fl.auto }); await refreshStatus(); renderSettings(root, refreshStatus); } catch (e) { toast(e.message, { error: true }); }
    } }, fl.auto ? '開' : '關'))),
    h('div.kv', h('span', '排隊中'), h('span', `${fl.queued} 件`)),
    fl.device && h('div.kv', h('span', '運算裝置'), h('span', `${({ cuda: 'GPU (CUDA / ROCm)', mps: 'Apple GPU (MPS)', cpu: 'CPU' })[fl.device] || fl.device} · ${fl.dtype || ''}`)),
    fl.device === 'cpu' && h('p.note', { style: { color: 'var(--warn)' } }, '沒有可用的顯示卡，AI 整理跑在 CPU 上會非常慢（一件可能要好幾分鐘）。'),
    h('div.kv', h('span', '還沒整理'), h('span', `${missing} 件`)),
    missing > 0 && h('button.btn.btn-block.btn-sm', { style: { marginTop: '12px' }, onclick: async () => {
      try { const r = await api.flattenAll(); toast(`已排入 ${r.queued} 件，每件約 10 秒`); const { loadAll } = await import('../state.js'); await loadAll(); await refreshStatus(); renderSettings(root, refreshStatus); }
      catch (e) { toast(e.message, { error: true }); }
    } }, icon('wand-sparkles', 'i-sm'), `整理全部 ${missing} 件`),
    h('p.note', '用本機的 FLUX.2 [klein] 4B 把皺皺、歪歪的衣服照片重畫成正面、攤平的商品圖，不用錢、照片不外傳。AI 可能會改到細節（印花、字樣），每件都可以切回去背圖或原照，也能重新整理換一張。'),
  );
}

/** 備份整個衣櫃（衣物、照片、穿搭、紀錄）成一個檔案，或從備份還原 */
function backupPanel() {
  const input = h('input', { type: 'file', accept: '.gz,.tgz,application/gzip', hidden: true, onchange: async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const info = await restoreBackup(file, false);
      const ok = await confirmSheet({
        title: '用這份備份取代目前的衣櫃？',
        body: `備份裡有 ${info.items} 件衣物、${info.outfits} 套穿搭、${info.wears} 筆穿著紀錄。目前的衣櫃會先自動存一份到伺服器的 data/backups/。`,
        ok: '還原', danger: true,
      });
      if (!ok) return;
      const r = await restoreBackup(file, true);
      toast(`已還原 ${r.items} 件衣物`);
      setTimeout(() => location.reload(), 800);
    } catch (e) { toast(e.message, { error: true }); }
  } });
  return h('div.panel', { style: { marginTop: '14px' } },
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' } },
      h('a.btn.btn-sm', { href: '/api/backup', download: '' }, icon('download', 'i-sm'), '下載備份'),
      h('button.btn.btn-sm.btn-ghost', { onclick: () => input.click() }, icon('upload', 'i-sm'), '從備份還原'),
    ),
    input,
    h('p.note', '備份是一個 .tar.gz 檔，包含所有衣物、照片、穿搭和穿著紀錄，換電腦或重灌時用。不含每日通知的訂閱。'),
  );
}

/** 輸入名字的小視窗 */
export function askName(title, value = '') {
  return new Promise((resolve) => {
    let done = false;
    sheet((close) => {
      const input = h('input.input', { value, maxLength: 20, placeholder: '名字', onkeydown: (e) => { if (e.key === 'Enter') ok(); } });
      const ok = () => { const v = input.value.trim(); if (!v) return; done = true; resolve(v); close(); };
      setTimeout(() => input.focus(), 50);
      return h('div',
        h('h3.display-zh', { style: { fontSize: '24px' } }, title),
        input,
        h('div', { style: { display: 'grid', gap: '10px', marginTop: '18px' } },
          h('button.btn.btn-accent.btn-block', { onclick: ok }, '確定'),
          h('button.btn.btn-ghost.btn-block', { onclick: () => close() }, '取消')));
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}

/** 家人共用：每個人有自己的衣櫃、穿搭、紀錄、全身照和行事曆；辨識引擎等設定共用 */
function profilesPanel(st, root, refreshStatus) {
  const cur = st.profile || '';
  const label = (p) => p.name || (p.id ? '' : '我');
  const redraw = async () => { await refreshStatus(); renderSettings(root, refreshStatus); };
  return h('div.panel',
    st.profiles.map((p) => h('div.kv',
      h('span', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, icon('user-round', 'i-sm'), label(p), p.id === cur && h('span.chip.chip-sm.on', '目前')),
      h('span', { style: { display: 'flex', gap: '6px' } },
        p.id !== cur && h('button.chip.chip-sm', { onclick: () => switchProfile(p.id) }, '切換'),
        h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '改名', title: '改名', onclick: async () => {
          const name = await askName('改名', label(p));
          if (!name) return;
          try { await api.renameProfile(p.id, name); await redraw(); } catch (e) { toast(e.message, { error: true }); }
        } }, icon('pencil', 'i-sm')),
        p.id && h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '刪除', title: '刪除', onclick: async () => {
          const ok = await confirmSheet({ title: `刪除「${label(p)}」？`, body: '這個人的衣物、照片、穿搭和穿著紀錄都會刪除，無法復原。建議先下載備份。', ok: '刪除', danger: true });
          if (!ok) return;
          try { await api.deleteProfile(p.id); if (p.id === profile()) switchProfile(''); else await redraw(); } catch (e) { toast(e.message, { error: true }); }
        } }, icon('trash-2', 'i-sm')),
      ))),
    h('button.btn.btn-ghost.btn-block.btn-sm', { style: { marginTop: '12px' }, onclick: async () => {
      const name = await askName('新增家人');
      if (!name) return;
      try { const p = await api.addProfile(name); toast(`已新增「${name}」`); switchProfile(p.id); } catch (e) { toast(e.message, { error: true }); }
    } }, icon('user-plus', 'i-sm'), '新增家人'),
    h('p.note', '每個人有自己的衣櫃、穿搭建議、穿著紀錄、試穿全身照和行事曆。這支手機會記得上次選的人。'),
  );
}
