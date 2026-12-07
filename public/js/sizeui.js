// 尺寸的介面：設定頁的身材數據、衣物頁的尺寸表與建議尺寸、比較不同尺寸的試穿。
import { h, icon, toast, fold } from './ui.js';
import { api } from './api.js';
import { state } from './state.js';
import { t } from './i18n.js';
import { SIZE_LABELS, parseSizeText, sizeChartText, recommendSize, colLabel } from './sizes.js';
import { openSizeCompare, tryOnAvailable } from './tryon.js';

const FIT_NAME = { tight: '合身', regular: '標準', loose: '寬鬆' };
const UNIT = { weight: 'kg' };
const body = () => state.status?.body || null;

/** 設定頁：身高、體重、各部位圍度、喜歡的穿法（改了就存） */
export function bodyPanel(onSaved) {
  const b = { ...(body() || {}) };
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const r = await api.settings({ body: b });
        if (state.status) state.status.body = r.body || null;
        onSaved?.();
      } catch (e) { toast(e.message, { error: true }); }
    }, 500);
  };
  const field = (k) => h('label.body-field', h('span', SIZE_LABELS[k]),
    h('span.body-input', h('input.input', {
      type: 'number', inputmode: 'decimal', min: 0, step: k === 'foot' ? 0.5 : 1, value: b[k] ?? '', placeholder: '—', 'aria-label': SIZE_LABELS[k],
      oninput: (e) => { const n = parseFloat(e.target.value); if (n > 0) b[k] = n; else delete b[k]; save(); },
    }), h('em', UNIT[k] || 'cm')));
  const fitSeg = h('div.seg', Object.entries(FIT_NAME).map(([k, label]) => h('button', {
    'aria-pressed': String((b.fit || 'regular') === k),
    onclick: () => { b.fit = k; fitSeg.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(Object.keys(FIT_NAME)[i] === k))); save(); },
  }, label)));
  return h('div',
    h('div.body-grid', ['height', 'weight', 'chest', 'waist', 'hip', 'shoulder', 'inseam', 'foot'].map(field)),
    h('div.kv', { style: { marginTop: '12px' } }, h('span', '喜歡的穿法'), fitSeg),
    h('p.note', '量身體（不是衣服）：胸圍量最寬處、腰圍量肚臍上方最細處、腳長從腳跟到最長的腳趾。填越多，建議越準；只存在你的伺服器。'),
  );
}

/** 設定頁收合列的摘要：「170 cm・65 kg・標準」 */
export function bodySummary() {
  const b = body();
  if (!b) return t('還沒填');
  return [b.height && `${b.height} cm`, b.weight && `${b.weight} kg`, t(FIT_NAME[b.fit || 'regular'])].filter(Boolean).join('・');
}

/** 這件衣服的建議尺寸（沒有尺寸表或身材數據回傳 null） */
export const adviseSize = (it) => recommendSize(it.sizeChart, body(), { category: it.category });

const fmtDiff = (d) => (d > 0 ? `+${d}` : String(d));
/** 「胸圍 +14 cm」 */
const noteText = (n) => `${t(SIZE_LABELS[n.key])} ${fmtDiff(n.diff)} ${n.key === 'weight' ? 'kg' : 'cm'}`;

/**
 * 比較尺寸要試穿哪幾個：建議的那個和前後各一個，鬆緊一樣的合在一起（畫出來會一樣），最多 3 張。
 * 回傳 [{ label: 'S / M', fit, verdict }]
 */
export function compareChoices(rec) {
  if (!rec?.best) return [];
  const k = rec.sizes.findIndex((s) => s.size === rec.best);
  const near = rec.sizes.slice(Math.max(0, k - 1), k + 2);
  const byFit = new Map();
  for (const s of near) { const g = byFit.get(s.fit) || { fit: s.fit, sizes: [], verdict: s.verdict }; g.sizes.push(s.size); byFit.set(s.fit, g); }
  return [...byFit.values()].slice(0, 3).map((g) => ({ label: g.sizes.join(' / '), fit: g.fit, verdict: g.verdict }));
}

/**
 * 衣物頁的「尺寸」收合區：建議尺寸、尺寸表（每個尺寸穿起來偏緊還是偏鬆）、自己的尺寸、貼上或編輯尺寸表。
 * save(patch) 會直接存到伺服器並回傳新的衣物。
 */
export function sizeFold(it, save) {
  const body2 = h('div.size-body');
  const summary = () => {
    const rec = adviseSize(it);
    return [it.size && t('選 {s}', { s: it.size }), rec?.best && t('建議 {s}', { s: rec.best }), !it.size && !rec?.best && it.sizeChart && t('有尺寸表')]
      .filter(Boolean).join('・') || t('還沒填');
  };
  const el = fold('item-size', '尺寸', summary, body2);
  const commit = async (patch) => {
    try { Object.assign(it, await save(patch)); draw(); el.update(); } catch (e) { toast(e.message, { error: true }); }
  };

  function draw() {
    const chart = it.sizeChart;
    const rec = adviseSize(it);
    const parts = [];
    if (rec?.best) {
      const best = rec.sizes.find((s) => s.size === rec.best);
      parts.push(h('div.size-advice', icon('sparkles', 'i-sm'),
        h('span', h('b', t('建議 {s}', { s: rec.best })), ' ', best.notes.map(noteText).join('、'), t('（{fit}）', { fit: t(FIT_NAME[body()?.fit || 'regular']) }))));
    } else if (chart && !body()) {
      parts.push(h('p.note', { style: { margin: 0 } }, h('span', '到設定填身高、胸圍、腰圍等數據，就能建議尺寸。'), ' ', h('a', { href: '#/settings' }, '去填')));
    } else if (rec?.missing?.length) {
      parts.push(h('p.note', { style: { margin: 0 } }, t('這張尺寸表要比對：{keys}；到設定補上就能建議。', { keys: rec.missing.map((k) => t(SIZE_LABELS[k])).join('、') })));
    }

    if (chart) {
      const verdict = new Map((rec?.sizes || []).map((s) => [s.size, s]));
      parts.push(h('div.size-table-wrap', h('table.size-table',
        h('thead', h('tr', h('th', '尺寸'), chart.cols.map((k) => h('th', colLabel(chart, k))), rec?.sizes?.length ? h('th', '') : null)),
        h('tbody', chart.rows.map((r) => h('tr', {
          class: [r.size === rec?.best && 'best', r.size === it.size && 'mine'].filter(Boolean).join(' '),
          onclick: () => commit({ size: r.size === it.size ? null : r.size }),
        },
        h('td', h('b', r.size)),
        chart.cols.map((k) => h('td', r.v[k] ? (r.v[k][0] === r.v[k][1] ? r.v[k][0] : `${r.v[k][0]}-${r.v[k][1]}`) : '—')),
        rec?.sizes?.length ? h('td', verdict.get(r.size) ? h('span.size-verdict.v-' + verdict.get(r.size).fit, verdict.get(r.size).verdict) : '') : null))),
      )), h('p.note', { style: { margin: '6px 0 0' } }, chart.kind === 'body' ? '這是「適合的身體尺寸」表。' : '這是衣服本身的尺寸；平量（攤平量一邊）的數字會自動乘 2 再比較。', ' ', '點一列設成你的尺寸。'));
    } else {
      parts.push(h('div.field', h('div.field-label', it.wish ? '想買的尺寸' : '我的尺寸'),
        h('input.input', { value: it.size || '', placeholder: '例如 M、28、26.5', onchange: (e) => commit({ size: e.target.value.trim() || null }) })));
    }

    // 比較不同尺寸的試穿：建議的和前後各一個
    const choices = compareChoices(rec);
    if (tryOnAvailable() && it.category !== '內衣' && choices.length > 1) {
      parts.push(h('button.btn.btn-sm.btn-block', { onclick: () => openSizeCompare(it, choices) }, icon('person-standing', 'i-sm'), t('比較 {n} 種尺寸穿起來的樣子', { n: choices.length })));
    }

    // 尺寸表：商品頁讀不到時自己貼（從網頁複製表格）或打字
    const ta = h('textarea.textarea.size-text', { rows: 4, placeholder: '尺寸\t胸寬\t衣長\nS\t50\t68\nM\t53\t70' });
    ta.value = sizeChartText(chart); // textarea 的內容不能用 value 屬性設
    parts.push(h('details.size-edit',
      h('summary', chart ? '編輯尺寸表' : '貼上或填寫尺寸表'),
      h('p.note', '從商品頁複製尺寸表貼上，或自己打：第一列是欄位（胸寬、衣長、腰圍…），每列一個尺寸，用 Tab、逗號或空白隔開。沒有尺寸表也沒關係。'),
      ta,
      h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
        h('button.btn.btn-sm', { onclick: () => {
          const c = parseSizeText(ta.value);
          if (!c) return toast('看不懂這個表格：第一列要有欄位名稱（例如 胸寬、腰圍），第一欄是尺寸', { error: true });
          commit({ sizeChart: c });
        } }, icon('check', 'i-sm'), '存尺寸表'),
        chart && h('button.btn.btn-ghost.btn-sm', { onclick: () => commit({ sizeChart: null }) }, icon('trash-2', 'i-sm'), '清除')),
    ));
    body2.replaceChildren(...parts);
  }
  draw();
  return el;
}
