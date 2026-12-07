// 尺寸：解析尺寸表（商品頁的表格、或使用者貼上的文字），再依自己的身材數據建議尺寸。
// 純函式，不碰 DOM：瀏覽器和伺服器（lib/product.js 讀商品頁）共用。
//
// 尺寸表格式：{ kind: 'garment'|'body', cols: ['chest', 'length'], rows: [{ size: 'M', v: { chest: [104, 104], length: [70, 70] } }] }
//   garment＝衣服本身的尺寸（平量或圍度），body＝「適合的身體尺寸」（常是範圍，例如胸圍 88-96）
// 身材數據：{ height, weight, chest, waist, hip, shoulder, inseam, foot, fit: 'tight'|'regular'|'loose' }（公分、公斤）

/** 欄位名稱 → 代號。順序有關係：「內長」要比「長」先判斷 */
const KEYS = [
  ['inseam', /內長|股下|inseam/i],
  ['foot', /腳長|足長|foot|^jp$|^cm$|鞋墊/i],
  ['chest', /胸|bust|chest/i],
  ['waist', /腰|waist/i],
  ['hip', /臀|hip/i],
  ['shoulder', /肩|shoulder/i],
  ['sleeve', /袖|sleeve/i],
  ['thigh', /大腿|腿圍|thigh/i],
  ['height', /身高|height/i],
  ['weight', /體重|weight/i],
  ['length', /衣長|褲長|裙長|總長|全長|長度|length/i],
];
export const SIZE_LABELS = { chest: '胸圍', waist: '腰圍', hip: '臀圍', shoulder: '肩寬', sleeve: '袖長', thigh: '大腿', length: '長度', inseam: '內長', height: '身高', weight: '體重', foot: '腳長' };

const keyOf = (s) => KEYS.find(([, re]) => re.test(String(s).trim()))?.[0] || null;
const SIZE_RE = /^(?:[2-6]?X{0,3}[SML]|XXS|F|FREE|ONE ?SIZE|均碼|單一尺寸|\d{1,3}(?:\.5)?(?:\/\d{2,3})?)(?:號|碼)?$/i;
const isSize = (s) => SIZE_RE.test(String(s).replace(/\s+/g, '').trim());
const cleanSize = (s) => String(s).replace(/\s+/g, '').replace(/[號碼]$/, '').toUpperCase().replace('FREE', 'F');

/** 「96」「96cm」「85-91」「85～91」→ [低, 高]；看不懂回傳 null */
export function parseRange(s, inch = false) {
  const nums = String(s).replace(/，/g, ',').match(/\d+(?:\.\d+)?/g);
  if (!nums) return null;
  const v = nums.slice(0, 2).map(Number).map((n) => (inch ? +(n * 2.54).toFixed(1) : n));
  return v.length === 2 && /[-~～–—至到]/.test(s) ? [Math.min(...v), Math.max(...v)] : [v[0], v[0]];
}

/** 表格（二維字串陣列）→ 尺寸表；看不出是尺寸表回傳 null */
export function parseSizeTable(cells) {
  const grid = cells.map((r) => r.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim())).filter((r) => r.some(Boolean));
  if (grid.length < 2) return null;
  const sizeShare = (list) => list.filter(isSize).length / Math.max(1, list.length);
  // 尺寸在第一欄（每列一個尺寸）還是第一列（每欄一個尺寸）
  let rows = grid;
  if (sizeShare(grid.slice(1).map((r) => r[0])) < 0.6 && sizeShare(grid[0].slice(1)) >= 0.6) {
    rows = grid[0].map((_, i) => grid.map((r) => r[i] ?? ''));
  }
  const head = rows[0];
  const inch = /inch|英吋|\bin\b|"/i.test(head.join(' '));
  const cols = head.map((h, i) => (i ? keyOf(h) : null));
  if (!cols.some(Boolean)) return null;
  const out = [];
  for (const r of rows.slice(1)) {
    if (!isSize(r[0])) continue;
    const v = {};
    cols.forEach((k, i) => { if (k && !v[k]) { const x = parseRange(r[i], inch); if (x) v[k] = x; } });
    if (Object.keys(v).length) out.push({ size: cleanSize(r[0]), v });
  }
  if (!out.length) return null;
  const used = [...new Set(cols.filter(Boolean))].filter((k) => out.some((r) => r.v[k]));
  // 身體尺寸表：圍度寫成範圍，或標題寫著「適合／身體／建議」
  const ranged = out.some((r) => ['chest', 'waist', 'hip', 'height', 'weight'].some((k) => r.v[k] && r.v[k][0] !== r.v[k][1]));
  const kind = ranged || /適合|身體|建議|body/i.test(head.join(' ')) || used.every((k) => ['height', 'weight'].includes(k)) ? 'body' : 'garment';
  const labels = {};
  cols.forEach((k, i) => { if (k && used.includes(k) && !labels[k]) labels[k] = head[i].replace(/[（(].*$/, '').trim().slice(0, 8) || SIZE_LABELS[k]; });
  return { kind, cols: used, rows: out, labels };
}

/** 貼上的文字（從網頁複製的表格，用 Tab、逗號或空白分隔）→ 尺寸表 */
export function parseSizeText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const cells = lines.map((l) => (l.includes('\t') ? l.split('\t') : l.includes(',') || l.includes('，') ? l.split(/[,，]/) : l.split(/\s+/)));
  return parseSizeTable(cells);
}

/** 欄位顯示的名稱：尺寸表原本寫的（「胸寬」和「胸圍」意思不同），沒有就用預設的 */
export const colLabel = (chart, k) => chart?.labels?.[k] || SIZE_LABELS[k];

/** 尺寸表 → 可以編輯的文字（Tab 分隔，第一列是欄位名稱） */
export function sizeChartText(chart) {
  if (!chart?.rows?.length) return '';
  const fmt = ([a, b]) => (a === b ? String(a) : `${a}-${b}`);
  return [['尺寸', ...chart.cols.map((k) => colLabel(chart, k))].join('\t'),
    ...chart.rows.map((r) => [r.size, ...chart.cols.map((k) => (r.v[k] ? fmt(r.v[k]) : ''))].join('\t'))].join('\n');
}

// ---------- 建議尺寸 ----------
// 衣服圍度 − 身體圍度（鬆份）合適的範圍，依穿起來的感覺分三種
const EASE = {
  top: {
    chest: { tight: [2, 8], regular: [8, 18], loose: [18, 32] },
    shoulder: { tight: [-2, 1], regular: [0, 3], loose: [2, 10] },
    waist: { tight: [2, 10], regular: [8, 22], loose: [18, 36] },
  },
  bottom: {
    waist: { tight: [-3, 1], regular: [0, 4], loose: [3, 9] },
    hip: { tight: [2, 6], regular: [5, 12], loose: [10, 22] },
    thigh: { tight: [1, 5], regular: [4, 10], loose: [9, 20] },
    inseam: { tight: [-3, 2], regular: [-3, 2], loose: [-3, 3] },
  },
  shoe: { foot: { tight: [0.3, 0.8], regular: [0.5, 1.5], loose: [1, 2] } },
};
const WEIGHT = { chest: 3, waist: 3, hip: 2, foot: 4, shoulder: 1, thigh: 1, inseam: 1, height: 1.5, weight: 1.5 };
// 平量（衣服攤平量一邊）的數字小於這些，就當成平量、乘 2 才是圍度
const FLAT_BELOW = { chest: 75, waist: 55, hip: 65, thigh: 40 };
const groupOf = (category) => (category === '鞋子' ? 'shoe' : category === '下身' ? 'bottom' : 'top');
const mid = ([a, b]) => (a + b) / 2;

/**
 * 建議尺寸。回傳 null（資料不夠）或
 * { best, primary, sizes: [{ size, verdict: '太小'|'偏緊'|'剛好'|'偏鬆'|'太大', fit: 'tight'|'regular'|'loose'|'oversized', notes: [{ key, diff }] }], missing }
 */
export function recommendSize(chart, body, { category = '上衣', fit } = {}) {
  if (!chart?.rows?.length || !body) return null;
  const want = fit || body.fit || 'regular';
  const group = groupOf(category);
  const rows = chart.rows.map((r) => ({ ...r, v: { ...r.v } }));
  // 鞋子的尺寸表只有尺寸（22.5、26 這種）時，尺寸本身就是腳長
  if (group === 'shoe' && !chart.cols.includes('foot')) for (const r of rows) { const n = Number(r.size); if (n >= 18 && n <= 32) r.v.foot = [n, n]; }
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.v)))];
  const usable = keys.filter((k) => body[k] > 0 && (chart.kind === 'body' ? true : EASE[group][k]));
  if (!usable.length) {
    const need = chart.kind === 'body' ? keys : keys.filter((k) => EASE[group][k]);
    return need.length ? { best: null, sizes: [], missing: need } : null;
  }
  const primary = usable.sort((a, b) => (WEIGHT[b] || 1) - (WEIGHT[a] || 1))[0];
  const sizes = rows.map((r) => {
    let score = 0;
    const notes = [];
    let verdict = '剛好';
    for (const k of usable) {
      if (!r.v[k]) continue;
      const b = body[k];
      let off; // 負的＝太小、正的＝太大（離合適範圍多遠）
      let diff;
      if (chart.kind === 'body') {
        const [lo, hi] = r.v[k];
        // 身體尺寸表：落在範圍內最好；想穿寬鬆就挑範圍偏上一點的身體尺寸
        const shift = want === 'loose' ? -2 : want === 'tight' ? 2 : 0;
        off = b + shift < lo ? b + shift - lo : b + shift > hi ? b + shift - hi : 0;
        off = -off; // 身體比範圍小＝衣服太大
        diff = +(mid(r.v[k]) - b).toFixed(1);
      } else {
        const g = mid(r.v[k]) * (FLAT_BELOW[k] && mid(r.v[k]) < FLAT_BELOW[k] && b > FLAT_BELOW[k] ? 2 : 1);
        diff = +(g - b).toFixed(1);
        const [lo, hi] = EASE[group][k][want];
        off = diff < lo ? diff - lo : diff > hi ? diff - hi : 0;
        // 都在合適範圍內時，越接近範圍中間越好
        score += Math.abs(diff - (lo + hi) / 2) * 0.02 * (WEIGHT[k] || 1);
      }
      score += Math.abs(off) * (WEIGHT[k] || 1);
      notes.push({ key: k, diff });
      if (k === primary) {
        const tol = group === 'shoe' ? 0.6 : 6;
        verdict = off < -tol ? '太小' : off < 0 ? '偏緊' : off > tol * 1.6 ? '太大' : off > 0 ? '偏鬆' : '剛好';
      }
    }
    return { size: r.size, verdict, fit: { 太小: 'tight', 偏緊: 'tight', 剛好: want === 'regular' ? 'regular' : want, 偏鬆: 'loose', 太大: 'oversized' }[verdict], notes, score };
  });
  // 分數一樣（夾在兩個尺寸中間）時選大的：衣服小了沒辦法穿，大一點還能穿
  const best = sizes.map((x, i) => ({ x, i })).sort((a, b) => a.x.score - b.x.score || b.i - a.i)[0].x;
  return { best: best.size, primary, sizes: sizes.map(({ score, ...s }) => s), missing: keys.filter((k) => !body[k] && (chart.kind === 'body' || EASE[group][k])) };
}

// ---------- 存進資料前的檢查（伺服器用） ----------
const KEY_SET = new Set(KEYS.map(([k]) => k));
/** 尺寸表只留認得的欄位與合理的數字；不合格回傳 null */
export function cleanChart(c) {
  if (!c || typeof c !== 'object' || !Array.isArray(c.rows)) return null;
  const rows = c.rows.slice(0, 24).map((r) => {
    const v = {};
    for (const [k, x] of Object.entries(r?.v || {})) {
      if (!KEY_SET.has(k) || !Array.isArray(x)) continue;
      const [a, b] = x.map(Number);
      if (a > 0 && a < 400 && b >= a && b < 400) v[k] = [a, b];
    }
    return { size: String(r?.size ?? '').slice(0, 12).trim(), v };
  }).filter((r) => r.size && Object.keys(r.v).length);
  if (!rows.length) return null;
  const cols = (Array.isArray(c.cols) ? c.cols : []).filter((k) => KEY_SET.has(k) && rows.some((r) => r.v[k]));
  const labels = {};
  for (const [k, v] of Object.entries(c.labels || {})) if (KEY_SET.has(k) && typeof v === 'string' && v.trim()) labels[k] = v.trim().slice(0, 8);
  return { kind: c.kind === 'body' ? 'body' : 'garment', cols: cols.length ? cols : [...new Set(rows.flatMap((r) => Object.keys(r.v)))], rows, labels };
}
const BODY_RANGE = { height: [80, 230], weight: [20, 250], chest: [50, 180], waist: [40, 180], hip: [50, 200], shoulder: [25, 70], inseam: [40, 110], foot: [15, 35] };
export const BODY_KEYS = Object.keys(BODY_RANGE);
/** 身材數據只留合理範圍內的數字 */
export function cleanBody(b) {
  if (!b || typeof b !== 'object') return null;
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(BODY_RANGE)) { const n = Number(b[k]); if (n >= lo && n <= hi) out[k] = Math.round(n * 10) / 10; }
  if (['tight', 'regular', 'loose'].includes(b.fit)) out.fit = b.fit;
  return Object.keys(out).length ? out : null;
}
