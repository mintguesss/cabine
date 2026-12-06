// 翻譯引擎（前端與伺服器共用，不依賴瀏覽器）。
// 1. 完全相同的句子：直接查表。
// 2. 有變數的句子（「穿了 3 次」）：字典裡寫成「穿了 {n} 次」，比對後把變數也翻譯再填回去。
// 3. 衣物名稱（「炭灰千鳥格西裝外套」）：用顏色、花紋、品項等詞彙從左到右拆開，全部認得才翻（使用者自己取的名字就保留原文）。
// 4. 用「・」「、」「，」串起來的片段：分開翻再接回去。
const CJK = /[㐀-鿿]/;
const SEPS = { ' · ': ' · ', '・': ' · ', '、': ', ', '，': ', ', '／': ' / ', ' × ': ' × ', ' ＋ ': ' + ', '＋': ' + ' };
const SEP_RE = /( · |・|、|，|／| × | ＋ |＋)/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeTranslator(dict, terms = {}) {
  const patterns = Object.keys(dict).filter((k) => /\{\w+\}/.test(k)).map((k) => {
    const names = [];
    const src = k.split(/(\{\w+\})/).map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (m) { names.push(m[1]); return '(.+?)'; }
      return escapeRe(part);
    }).join('');
    return { re: new RegExp('^' + src + '$', 's'), names, out: dict[k], lit: k.replace(/\{\w+\}/g, '').length };
  }).sort((a, b) => b.lit - a.lit);
  const termKeys = Object.keys(terms).sort((a, b) => b.length - a.length);

  function segment(s, capFirst) {
    const words = [];
    let i = 0;
    while (i < s.length) {
      if (s[i] === ' ') { i++; continue; }
      const k = termKeys.find((key) => s.startsWith(key, i));
      if (!k) return null;
      words.push(terms[k]);
      i += k.length;
    }
    const out = words.join(' ').replace(/\s+/g, ' ').trim();
    return out ? (capFirst ? out[0].toUpperCase() + out.slice(1) : out) : null;
  }

  function tr(s, depth = 0) {
    if (typeof s !== 'string' || !CJK.test(s)) return s;
    // 句子中間的衣物詞彙用小寫（「the leather jacket」）
    if (depth > 0 && terms[s] != null) return terms[s];
    if (dict[s] != null) return dict[s];
    const trimmed = s.trim();
    if (trimmed !== s && dict[trimmed] != null) return s.replace(trimmed, dict[trimmed]);
    if (depth > 4) return s;
    for (const p of patterns) {
      const m = p.re.exec(s);
      if (!m) continue;
      let out = p.out;
      p.names.forEach((n, i) => { out = out.split('{' + n + '}').join(tr(m[i + 1], depth + 1)); });
      // 句首是填進去的詞（例如品項名）時，第一個字母大寫
      return depth === 0 && p.out.startsWith('{') ? out.charAt(0).toUpperCase() + out.slice(1) : out;
    }
    const seg = segment(s, depth === 0);
    if (seg) return seg;
    // 分隔開的片段各自是獨立的詞，維持同一層（開頭大寫）；片段裡已經沒有分隔符號，不會無限遞迴
    if (SEP_RE.test(s)) return s.split(SEP_RE).map((part) => (SEPS[part] ?? tr(part, depth))).join('');
    return s;
  }

  /** 明確指定 key 的翻譯：先查表（找不到用原文），再把 {name} 換成參數。 */
  function t(key, params) {
    let out = dict[key] ?? tr(key);
    if (params && typeof out === 'string') out = out.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? tr(String(params[k])) : ''));
    return out;
  }
  return { tr, t };
}
