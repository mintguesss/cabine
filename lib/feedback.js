// 「哪裡不對？」：把使用者講的話轉成要改的欄位。
// 常見說法用規則直接判斷（馬上有結果、不會聽錯）；規則沒聽懂的才問本機的文字模型（試穿模型附的 Qwen3），
// 模型回的每一項都要在原句裡找得到根據，沒有就丟掉。結果一律先給使用者看過才套用。
import { COLOR_NAMES, PALETTE } from './colors.js';
import { CATEGORIES, SUBCATEGORIES } from './local/taxonomy.js';

const SUBS = [...new Map(SUBCATEGORIES.map((s) => [s.zh, s.category])).entries()].sort((a, b) => b[0].length - a[0].length);
const LENGTHS = { 上衣: ['短版', '一般', '長版'], 外套: ['短版', '一般', '長版'], 下身: ['短', '及膝', '中長', '長'], 洋裝連身: ['短', '及膝', '中長', '長'] };
const FITS = ['合身', '一般', '寬鬆'];
const HAS = {
  hem: ['上衣'], neckline: ['上衣', '洋裝連身'], sleeve: ['上衣', '洋裝連身', '外套'], tiedSleeves: ['上衣'],
  fitType: Object.keys(LENGTHS), length: Object.keys(LENGTHS),
};
const VALUES = { hem: ['外放', '紮進'], neckline: ['一字領', '平口', 'V領', '方領', ''], sleeve: ['無袖', '短袖', '長袖'], tiedSleeves: [true, false], fitType: FITS };

/** 這個修改合不合理（欄位、類別、值都對）；不合理回 false */
export function validChange(c, items) {
  if (c.field === 'redraw') return true;
  const it = items.find((i) => i.id === c.itemId);
  if (!it) return false;
  if (c.field === 'split') return it.category === '洋裝連身' || it.category === '上衣' || it.category === '下身';
  if (c.field === 'category') return CATEGORIES.includes(c.value) && c.value !== '內衣';
  if (c.field === 'subcategory') return typeof c.value === 'string' && c.value.length > 0 && c.value.length <= 20;
  if (c.field === 'color') return COLOR_NAMES.includes(c.value);
  if (!HAS[c.field]?.includes(it.category)) return false;
  return (c.field === 'length' ? LENGTHS[it.category] : VALUES[c.field]).includes(c.value);
}

// 句子裡講的是哪一件：「黑色那件」「外套」「裙子」…；講不出來回 null
const TARGET = [[/外套/, '外套'], [/裙|褲|下身/, '下身'], [/洋裝|連身/, '洋裝連身'], [/鞋|靴/, '鞋子'], [/包包|手提包|背包/, '包包'], [/上衣|衣服|襯衫|毛衣|T恤|帽T|領|袖/i, '上衣']];
function targetOf(s, items) {
  if (items.length === 1) return items[0];
  const name = items.find((i) => i.name && s.includes(i.name));
  if (name) return name;
  for (const [re, cat] of TARGET) if (re.test(s)) { const hit = items.filter((i) => i.category === cat); if (hit.length === 1) return hit[0]; }
  return null;
}
const pickFor = (field, s, items, last) => {
  const ok = (i) => i && HAS[field].includes(i.category);
  const t = targetOf(s, items);
  if (ok(t)) return t;
  if (ok(last)) return last;
  return items.find((i) => ok(i)) || null;
};
const shift = (list, cur, d) => list[Math.max(0, Math.min(list.length - 1, (list.indexOf(cur) < 0 ? list.indexOf('一般') < 0 ? 1 : list.indexOf('一般') : list.indexOf(cur)) + d))];
// 顏色的常見講法 → 色名
const COLOR_ALIAS = { 淺藍色: '淺藍', 粉色: '粉紅', 淺粉色: '淺粉', 深藍: '海軍藍', 藏青: '海軍藍', 淺綠: '薄荷綠', 深綠: '墨綠', 深灰: '炭灰', 棕: '咖啡', 褐: '咖啡', 深棕: '深咖啡', 米: '米白', 奶油: '米白', 杏: '米白' };
const COLOR_WORDS = [...COLOR_NAMES.map((n) => [n, n]), ...Object.entries(COLOR_ALIAS)].sort((a, b) => b[0].length - a[0].length);
const NOT = '(?:不是|並非|別|不要|不該|不應該|沒有|沒|變成|變|判成|認成|當成|畫成)';
const said = (s, word) => s.includes(word) && !new RegExp(NOT + '[^，。]{0,3}' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(s);

/** 規則判斷。回傳 { changes, rest }：rest 是規則沒聽懂的句子 */
export function parseRules(text, items) {
  const changes = [], rest = [];
  const put = (it, field, value) => {
    const c = { itemId: it?.id ?? null, field, value };
    if (!validChange(c, items)) return false;
    const k = changes.findIndex((x) => x.itemId === c.itemId && x.field === field);
    if (k >= 0) changes[k] = c; else changes.push(c);
    return true;
  };
  let last = null;
  const clauses = String(text || '').split(/[，,。.;；！!？?\n]|\s+|然後|還有|另外|而且/).map((s) => s.trim()).filter(Boolean);
  for (const s of clauses) {
    const before = changes.length;
    let hit = false;
    const on = (field, value) => { const it = pickFor(field, s, items, last); if (it && put(it, field, value)) { last = it; hit = true; } };
    const only = targetOf(s, items);

    if (/兩件|分開的|不是同一件|不是一件/.test(s) || (/不是(一件)?(洋裝|連身)/.test(s) && only?.category === '洋裝連身')) { if (only && put(only, 'split', true)) hit = true; }
    else if (/(是|應該是)(同?一件|洋裝|連身)/.test(s) && !/不是/.test(s) && only && put(only, 'category', '洋裝連身')) hit = true;

    if (/(不要|沒有|沒|不用|不該|別)[^，]{0,3}(紮|塞)/.test(s) || /蓋住|蓋在|(放|穿|垂)(在)?外面|太出來|露出(裙|褲)頭|(裙|褲)頭(都)?露/.test(s)) on('hem', '外放');
    else if (/紮|塞進/.test(s)) on('hem', '紮進');

    if (/袖/.test(s) && /綁|繞到|打結/.test(s)) { on('sleeve', '長袖'); on('tiedSleeves', true); }
    else if (/手臂.{0,8}(包|蓋|遮)/.test(s) && !/(不|沒).{0,3}(包|蓋|遮)/.test(s)) on('sleeve', '長袖');
    else for (const v of ['長袖', '短袖', '無袖']) if (said(s, v)) on('sleeve', v);

    if (said(s, '平口') || (/肩帶/.test(s) && /領|平/.test(s))) on('neckline', '平口');
    else if (/一字領|平肩|露肩/.test(s) && !new RegExp(NOT + '.{0,2}(一字領|平肩|露肩)').test(s)) on('neckline', '一字領');
    else if (/v\s*領/i.test(s) && !/不是.{0,2}v\s*領/i.test(s)) on('neckline', 'V領');
    else if (said(s, '方領')) on('neckline', '方領');
    else if (said(s, '圓領')) on('neckline', '');

    const fitTo = /寬(鬆)?一點|太(窄|緊|合身|貼)|不夠寬|(要|應該)(是)?寬|更寬/.test(s) ? '寬鬆' : /(合身|窄|緊|貼)一點|太(寬|鬆)|(要|應該)(是)?(合身|窄)/.test(s) ? '合身' : null;
    if (fitTo) on('fitType', fitTo);

    if (/長一點|太短|(要|應該)(更)?長(?!袖)|短一點|太長|(要|應該)(更)?短(?!袖)/.test(s) && !/袖/.test(s)) {
      const it = pickFor('length', s, items, last);
      if (it) on('length', shift(LENGTHS[it.category], it.length, /長一點|太短|(要|應該)(更)?長/.test(s) ? 1 : -1));
    }

    // 顏色、品項：要講「是／應該／改成」才算，不然「黑色那件」「裙子」只是在說哪一件
    const m = /(?:^|[^不])(?:是|應該|改成|換成|顏色)(.*)$/.exec(s);
    if (m && !/透/.test(s)) {
      const it = only || last || (items.length === 1 ? items[0] : null);
      const tail = m[1];
      const col = COLOR_WORDS.find(([w]) => tail.includes(w) && !new RegExp('不是.{0,2}' + w).test(tail));
      if (col && it && !/(那|這)件/.test(tail) && put(it, 'color', col[1])) hit = true;
      const sub = SUBS.find(([w]) => tail.includes(w) && !new RegExp('不是.{0,4}' + w, 'i').test(tail));
      if (sub && it) {
        if (sub[1] !== it.category) put(it, 'category', sub[1]);
        if (put(it, 'subcategory', sub[0])) hit = true;
      }
    }

    if (/多(了|出|一)|logo|標籤|圖案|印花跑|透(出|色|過)|破洞|變形|畫壞|手指|消失|不見|不像|怪/i.test(s) || /重畫|再(畫|試)一次/.test(s)) {
      if (changes.length === before) { put(null, 'redraw', true); hit = true; }
    }
    if (only) last = only;
    // 「不是牛仔襯衫」這種補充說明：前面已經聽懂了就不用再問
    if (!hit && !(changes.length && /^(這|那)?不是/.test(s)) && !/^(這|那)(件|個)?$/.test(s)) rest.push(s);
  }
  return { changes, rest };
}

/** 給文字模型的指示 */
export function askPrompt(items) {
  return `你把使用者對衣服圖片的抱怨，轉成要修改的欄位。只輸出 JSON，不要解釋。
衣服：
${items.map((i, k) => `${k + 1}. ${i.category}「${i.name}」`).join('\n')}
格式：{"changes":[{"item":編號,"欄位":"值"}],"redraw":true或false}
欄位與可用值：
category: ${CATEGORIES.filter((c) => c !== '內衣').join(' ')}
subcategory: 品項名稱，例如 T恤 毛衣 蛋糕裙 牛仔褲
color: ${COLOR_NAMES.join(' ')}
sleeve: 無袖 短袖 長袖
neckline: 一字領 平口 V領 方領 圓領
hem: 外放（上衣下襬蓋在裙子、褲子外面） 紮進
fitType: 寬鬆 一般 合身
length: 短版 長版 短 及膝 中長 長
只放使用者明確講到的，不確定就不要放。圖上多出東西、圖案錯、透色、變形，欄位表達不了的，redraw 設 true。
例：「褲子太窄了」→ {"changes":[{"item":2,"fitType":"寬鬆"}],"redraw":false}`;
}

// 模型說的欄位，原句裡至少要有相關的字
const GROUND = {
  category: /上衣|裙|褲|洋裝|連身|外套|鞋|包|配件|帽|下身/, subcategory: /./, color: /色|黑|白|灰|紅|粉|橘|黃|綠|藍|紫|咖啡|棕|米|金|銀|卡其/,
  sleeve: /袖|手臂/, neckline: /領|平口|肩|胸口|脖/, hem: /紮|塞|蓋|外面|露|下襬|衣襬|腰|裙頭|褲頭/, fitType: /寬|窄|緊|鬆|大|小|合身|貼/, length: /長|短|膝|大腿|小腿/,
};
/** 檢查文字模型的回答，只留合理、有根據的 */
export function readAnswer(raw, text, items) {
  let j;
  try { j = JSON.parse(/\{[\s\S]*\}/.exec(raw)[0]); } catch { return []; }
  const out = [];
  for (const c of Array.isArray(j.changes) ? j.changes.slice(0, 8) : []) {
    const it = items.length === 1 ? items[0] : items[Number(c?.item) - 1];
    if (!it) continue;
    for (const [field, re] of Object.entries(GROUND)) {
      let v = c[field];
      if (typeof v !== 'string' || !v || !re.test(text)) continue;
      // 有時會連說明一起抄回來（「外放（上衣下襬…）」）：只留前面的值
      v = v.split(/[（(]/)[0].trim();
      if (field === 'neckline' && v === '圓領') v = '';
      if (field === 'color') v = COLOR_WORDS.find(([w]) => v.includes(w))?.[1];
      // 品項只收原句裡真的有寫的名字，而且不是「不是○○」的那個
      if (field === 'subcategory' && !said(text, v)) continue;
      const ch = { itemId: it.id, field, value: v };
      if (v !== undefined && validChange(ch, items) && !(field === 'category' && v === it.category)) out.push(ch);
    }
  }
  if (j.redraw === true && !out.length) out.push({ itemId: null, field: 'redraw', value: true });
  return out;
}

/** ask(system, text) → 模型的回答；沒有文字模型或太忙就給 null，只用規則 */
export async function interpret(text, items, ask = null) {
  text = String(text || '').slice(0, 300);
  const { changes, rest } = parseRules(text, items);
  let asked = false, failed = false;
  if (rest.length && ask) {
    const raw = await ask(askPrompt(items), rest.join('，')).catch((e) => { console.warn('文字模型沒有回應：', e.message); return null; });
    asked = raw != null;
    failed = !asked;
    for (const c of raw ? readAnswer(raw, rest.join('，'), items) : []) {
      if (c.field === 'redraw' && changes.length) continue;
      if (!changes.some((x) => x.itemId === c.itemId && x.field === c.field)) changes.push(c);
    }
  }
  return { changes, asked, failed };
}

/** 一件衣服的修改 → 要寫進資料的欄位 */
export function toFields(it, changes) {
  const f = {};
  for (const { field, value } of changes) {
    if (field === 'color') f.colors = [{ name: value, hex: PALETTE[value], share: it.colors?.[0]?.share ?? 1 }, ...(it.colors || []).slice(1).filter((c) => c.name !== value)];
    else if (field === 'neckline') f.neckline = value || null;
    else if (['subcategory', 'sleeve', 'tiedSleeves', 'hem', 'fitType', 'length'].includes(field)) f[field] = value;
  }
  // 袖長改成別的，就不是綁在前面了
  if (f.sleeve && f.sleeve !== '長袖' && it.tiedSleeves) f.tiedSleeves = false;
  // 使用者親口講的版型、長度：之後畫圖要明講（自動判斷的不講，免得判斷錯反而畫歪）
  const saidNow = ['fitType', 'length'].filter((k) => k in f);
  if (saidNow.length) f.said = [...new Set([...(it.said || []), ...saidNow])];
  return f;
}
