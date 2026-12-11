// 設定：辨識引擎（本機／Claude）、AI 整理、試穿用的全身照、天氣位置、外觀、登出。
import { h, icon, toast, confirmSheet, sheet, fold } from '../ui.js';
import { api, restoreBackup, profile, switchProfile } from '../api.js';
import { state } from '../state.js';
import { searchCity, useCity, useLocation } from './outfits.js';
import { bodyPhotoPanel } from '../tryon.js';
import { bodyPanel, bodySummary } from '../sizeui.js';
import { notifyPanel, calendarPanel } from '../notify.js';
import { installPanel } from '../install.js';
import { LANGS, lang, setLang, t } from '../i18n.js';

// 洗衣提醒：每個類別穿幾次要洗（預設外套 3 次、其他 1 次）
function washSteppers(rules, redraw) {
  const save = async (cat, n) => {
    try { await api.settings({ washAfter: { ...rules, [cat]: n } }); state.status = await api.status(); redraw(); } catch (e) { toast(e.message, { error: true }); }
  };
  return h('div', ['上衣', '下身', '洋裝連身', '外套', '內衣'].map((cat) => {
    const n = rules[cat] || (cat === '外套' ? 3 : 1);
    return h('div.kv', h('span', cat),
      h('div.stepper', { style: { height: '36px', gap: '8px' } },
        h('button.btn.btn-ghost.btn-icon.btn-sm', { type: 'button', disabled: n <= 1, 'aria-label': '−', onclick: () => save(cat, n - 1) }, '−'),
        h('b', { style: { fontSize: '15px', minWidth: '4ch' } }, t('{n} 次', { n })),
        h('button.btn.btn-ghost.btn-icon.btn-sm', { type: 'button', disabled: n >= 30, 'aria-label': '+', onclick: () => save(cat, n + 1) }, '+')));
  }));
}

// 風格：精品（styles.css，預設）或改版前的經典版（styles-classic.css）
function setSkin(k) {
  if (k === 'classic') localStorage.setItem('skin', 'classic'); else localStorage.removeItem('skin');
  const classic = k === 'classic';
  document.getElementById('skin-css').href = classic ? 'styles-classic.css' : 'styles.css';
  if (classic) document.documentElement.dataset.skin = 'classic'; else delete document.documentElement.dataset.skin;
  document.querySelectorAll('meta[name=theme-color]').forEach((m, i) => { m.content = classic ? (i ? '#0e0e11' : '#ffffff') : '#16120e'; });
}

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
  const redraw = () => renderSettings(root, refreshStatus);
  const toggle = (on, patch) => h('button.chip.chip-sm', { 'aria-pressed': String(on), onclick: async () => {
    try { await api.settings(patch); await refreshStatus(); redraw(); } catch (e) { toast(e.message, { error: true }); }
  } }, on ? '開' : '關');
  const engineName = { local: t('本機免費模型') + (gpu ? '・GPU' : '・CPU'), claude: 'Claude Haiku 5.5' }[cur] || '';
  const missing = state.items.filter((i) => !i.images?.flat && i.flatStatus !== 'pending').length;
  const people = st?.profiles?.length || 0;
  const me = st?.profiles?.find((p) => p.id === (st.profile || ''));

  root.replaceChildren(...[
    h('section.page-head', h('h1.display', '設定')),

    // 一行就能設定的放最上面
    h('div.panel.quick-set',
      h('div.kv', h('span', '外觀'), h('div.seg', [['auto', '跟隨系統'], ['light', '淺色'], ['dark', '深色']].map(([k, l]) => h('button', {
        'aria-pressed': String(theme === k),
        onclick: () => { localStorage.setItem('theme', k); document.documentElement.dataset.theme = k; redraw(); },
      }, l)))),
      h('div.kv', h('span', '風格'), h('div.seg', [['boutique', '精品'], ['classic', '經典']].map(([k, l]) => h('button', {
        'aria-pressed': String((localStorage.getItem('skin') || 'boutique') === k),
        onclick: () => { setSkin(k); redraw(); },
      }, l)))),
      h('div.kv', h('span', lang === 'en' ? 'Language' : '語言'), h('div.seg', LANGS.map(([k, l]) => h('button', { 'aria-pressed': String(lang === k), onclick: () => { if (k !== lang) setLang(k); } }, l)))),
    ),

    h('h2.section-title', '穿搭'),
    fold('set-weather', '天氣位置', w ? `${w.place}・${t('體感')} ${w.temp}°C` : t('還沒設定'),
      h('div.link-form', { style: { marginTop: 0 } }, cityIn, searchBtn),
      cityResults,
      h('button.btn.btn-ghost.btn-sm', { style: { marginTop: '10px' }, onclick: async () => {
        try { const nw = await useLocation(); toast(`體感 ${nw.temp}°C`); redraw(); } catch (err) { toast(err.message, { error: true }); }
      } }, icon('map-pin', 'i-sm'), '使用目前位置'),
      h('p.note', '天氣來自 Open-Meteo，由瀏覽器直接查詢，只送出大約的座標。'),
    ),
    !demo && fold('set-notify', '每日穿搭通知', '', notifyPanel(redraw)),
    !demo && fold('set-calendar', '行事曆', st?.calendar ? t('已連結') : t('未連結'), calendarPanel(refreshStatus, redraw)),
    (() => { const f = fold('set-body', '我的尺寸', bodySummary, bodyPanel(() => f.update())); return f; })(),
    fold('set-laundry', '洗衣提醒', st?.laundryRemind === false ? t('關') : t('開'),
      h('div.kv', h('span', '記錄穿搭時提醒送洗'), h('span', toggle(st?.laundryRemind !== false, { laundryRemind: st?.laundryRemind === false }))),
      st?.laundryRemind !== false && washSteppers(st?.washAfter || {}, redraw),
      h('p.note', '上次洗完後穿到這個次數，記錄穿搭時，穿搭頁上方會出現「穿完記得洗」，按一下就標成待洗。鞋子、包包、配件不提醒。'),
    ),

    !demo && h('h2.section-title', 'AI'),
    !demo && fold('set-engine', '辨識引擎', engineName,
      h('div.settings-list', { role: 'radiogroup' },
        option('local', 'cpu', '本機免費模型', eng.local?.available
          ? `不花錢、照片不外傳${gpu ? '・顯示卡加速' : '・使用 CPU'}`
          : (eng.local?.note || '這台伺服器沒有本機模型'), eng.local?.available),
        option('claude', 'zap', 'Claude Haiku 5.5', eng.claude?.available
          ? '描述更細、能校正光線；每張約 US$0.001～0.002'
          : '尚未設定 API 金鑰（.env 的 ANTHROPIC_API_KEY）', eng.claude?.available),
      ),
      usage && h('div', { style: { marginTop: '12px' } },
        h('div.kv', h('span', 'Claude 用量'), h('span', `US$ ${usage.usd.toFixed(4)}${usage.budget ? ` / ${usage.budget}` : ''}`)),
      ),
    ),
    !demo && fold('set-flatten', 'AI 整理成商品圖', st?.flatten?.available
      ? [st.flatten.auto ? t('自動整理') : t('手動整理'), missing ? t('還沒整理 {n} 件', { n: missing }) : ''].filter(Boolean).join('・')
      : t('沒有安裝'), flattenPanel(st, root, refreshStatus)),
    !demo && st?.tryon?.available && fold('set-tryon', '虛擬試穿', [st.tryon.photos?.length > 1 ? t('{0} 張全身照', { 0: st.tryon.photos.length }) : st.tryon.photo ? t('已設定全身照') : t('還沒有全身照'), (st.tryon.candidates || 1) === 3 ? t('精選') : t('快速')].join('・'),
      bodyPhotoPanel(redraw),
      h('div.kv', { style: { marginTop: '10px' } }, h('span', '試穿品質'),
        h('div.seg', [[1, '快速'], [3, '精選']].map(([n, l]) => h('button', { 'aria-pressed': String((st.tryon.candidates || 1) === n), onclick: async () => {
          try { await api.settings({ tryonCandidates: n }); await refreshStatus(); redraw(); } catch (e) { toast(e.message, { error: true }); }
        } }, l)))),
      h('p.note', '精選：畫 3 張挑最像的一張，比較不會畫錯，但要等約 3 倍時間。'),
    ),

    h('h2.section-title', '裝置與資料'),
    fold('set-install', '安裝成 App', '', installPanel()),
    !demo && fold('set-shortcut', 'iPhone 捷徑', '',
      h('div.kv', h('span', '網址'), h('span', { style: { wordBreak: 'break-all', userSelect: 'all' } }, location.origin + '/api/inbox')),
      st?.profile && h('div.kv', h('span', '個人代碼（x-profile）'), h('span', { style: { userSelect: 'all' } }, st.profile)),
      h('p.note', '做一個捷徑把照片傳到這個網址，再打開「新增」就會看到。'),
      h('a.btn.btn-ghost.btn-block.btn-sm', { href: 'https://github.com/mintguesss/cabine/blob/main/docs/ios-shortcut.md', target: '_blank', rel: 'noopener', style: { marginTop: '10px' } }, icon('link', 'i-sm'), '捷徑設定步驟'),
    ),
    !demo && st?.profiles && fold('set-family', '家人共用', people > 1 ? t('{n} 人・目前：{name}', { n: people, name: me?.name || t('我') }) : t('只有你'), profilesPanel(st, root, refreshStatus)),
    fold('set-data', '資料與備份', t('{n} 件・{m} 套', { n: state.items.filter((i) => !i.wish).length, m: state.outfits.length }),
      h('div.kv', h('span', '資料存放'), h('span', demo ? '這個瀏覽器（線上試用版）' : '伺服器 data/ 資料夾')),
      !demo && h('div.kv', h('span', '登入保護'), h('span', st?.passwordSet ? '已啟用' : '未設定（只允許本機與區網）')),
      !demo && backupPanel(),
    ),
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
    h('p.note', '用本機的 FLUX.2 [klein] 把衣服照片重畫成攤平的商品圖。AI 可能改到印花或字樣，每件都能切回去背圖或原照。'),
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
  return h('div.panel', { style: { marginTop: '10px' } },
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' } },
      h('a.btn.btn-sm', { href: '/api/backup', download: '' }, icon('download', 'i-sm'), '下載備份'),
      h('button.btn.btn-sm.btn-ghost', { onclick: () => input.click() }, icon('upload', 'i-sm'), '從備份還原'),
    ),
    input,
    h('p.note', '一個 .tar.gz 檔，含衣物、照片、穿搭和紀錄。伺服器每週也會自動備份一份到 data/backups/。'),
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
    h('p.note', '每個人有自己的衣櫃、紀錄、全身照和行事曆。'),
  );
}
