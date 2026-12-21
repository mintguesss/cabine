// 穿搭推薦（本機規則，不花錢）：依氣溫、場合，從衣櫃裡挑出合理的組合並說明理由。
//   保暖度 ↔ 氣溫、正式度 ↔ 場合、顏色和諧（中性色百搭、亮色最多兩個）、花紋最多一件、
//   風格一致、最近穿過的稍微降低優先、多套推薦之間盡量不重複。
import { PALETTE, rgbToLab } from './colors.js';

const NEUTRALS = new Set(['黑', '炭灰', '灰', '淺灰', '白', '米白', '奶茶', '卡其', '駝色', '咖啡', '深咖啡', '海軍藍', '牛仔藍', '銀']);
const OCCASION_FORMALITY = { 日常: [1, 2.5], 上班: [3, 4], 約會: [2.5, 4], 聚會: [2, 3.5], 運動: [1, 1.5], 旅行: [1, 2.5], 正式場合: [4, 5], 居家: [1, 1.5] };
const CLASH = [['運動', '正式'], ['運動', '商務'], ['運動', '優雅'], ['羅莉塔', '運動'], ['羅莉塔', '商務'], ['龐克', '老錢'], ['機能', '優雅']];

const hexToRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
function hueOf(name, hex) {
  const [, a, b] = rgbToLab(hexToRgb(hex || PALETTE[name] || '#888888'));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

export function seasonOf(date = new Date()) {
  const m = date.getMonth() + 1;
  return m >= 3 && m <= 5 ? '春' : m >= 6 && m <= 8 ? '夏' : m >= 9 && m <= 11 ? '秋' : '冬';
}

/** 氣溫 → 需要的保暖程度與是否要外套。 */
function weatherNeeds(temp) {
  if (temp == null) return null;
  if (temp >= 28) return { level: 'hot', outer: 'no', top: [1, 2], text: `${temp}°C 很熱` };
  if (temp >= 23) return { level: 'warm', outer: 'no', top: [1, 2.5], text: `${temp}°C 溫暖` };
  if (temp >= 18) return { level: 'mild', outer: 'optional', top: [1, 3], outerW: [2, 3], text: `${temp}°C 舒適偏涼` };
  if (temp >= 12) return { level: 'cool', outer: 'yes', top: [2, 4], outerW: [3, 4], text: `${temp}°C 有點冷` };
  return { level: 'cold', outer: 'yes', top: [3, 5], outerW: [4, 5], base: true, text: `${temp}°C 很冷` };
}

/**
 * 白天（7～22 點）體感溫差大、早晚偏涼：要一件好穿脫的薄外套。
 * 本來就該穿外套的天氣不用另外處理。range = [最低, 最高]
 */
export function swingOf(range, needs) {
  if (!Array.isArray(range) || range.length !== 2 || range.some((x) => x == null || x === '')) return null;
  const [lo, hi] = range.map(Number);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 7 || lo >= 20) return null;
  if (!needs || needs.outer === 'yes') return null;
  return { lo: Math.round(lo), hi: Math.round(hi) };
}

const inRange = (v, [lo, hi]) => (v < lo ? lo - v : v > hi ? v - hi : 0);

// 氣溫對應的季節：有溫度時也要看季節，草編包、毛帽這類保暖度看不出來的才不會配錯天氣
const TEMP_SEASONS = { hot: ['夏'], warm: ['夏', '春'], mild: ['春', '秋'], cool: ['秋', '冬', '春'], cold: ['冬', '秋'] };
const RAIN_SHOES = new Set(['雨靴']);
const OPEN_SHOES = new Set(['涼鞋', '拖鞋', '夾腳拖']);
// 大地色：全身都是這些時有「同色系」的質感
const EARTH = new Set(['駝色', '咖啡', '深咖啡', '奶茶', '卡其', '米白', '白', '橄欖綠', '墨綠', '磚紅', '芥末黃']);
const colorName = (it) => it.colors?.[0]?.name;

/** 單件衣服適不適合今天（氣溫、場合、季節、最近有沒有穿過）。 */
function itemFit(it, ctx) {
  let s = 0;
  const [flo, fhi] = OCCASION_FORMALITY[ctx.occasion] || [1, 5];
  s -= inRange(it.formality || 2, [flo - 0.5, fhi + 0.5]) * 1.2;
  if (ctx.needs) {
    if (['上衣', '洋裝連身'].includes(it.category)) {
      const off = inRange(it.warmth || 2, ctx.needs.top);
      s -= off * 0.9 + (off >= 2 ? 1 : 0); // 差兩級以上（大熱天穿毛衣）：配色再好也不行
    }
    if (it.category === '外套' && ctx.swing) s -= inRange(it.warmth || 3, [1.5, 3]) * 0.9;
    else if (it.category === '外套' && ctx.needs.outerW) s -= inRange(it.warmth || 3, ctx.needs.outerW) * 0.9;
    if (it.category === '下身' && ctx.needs.level === 'hot' && (it.warmth || 2) >= 3) s -= 0.8;
    if (it.category === '下身' && ctx.needs.level === 'cold' && (it.warmth || 2) <= 1) s -= 1.2;
    // 鞋子：大熱天不穿靴子，冷天不穿涼鞋拖鞋
    if (it.category === '鞋子' && ctx.needs.level === 'hot' && (it.warmth || 2) >= 4) s -= 1.5;
    if (it.category === '鞋子' && ['cool', 'cold'].includes(ctx.needs.level) && (it.warmth || 2) <= 1) s -= 1.5;
    // 保暖度管不到的（包包、配件、鞋子）靠季節判斷；上衣外套已經看保暖度，季節只輕輕扣
    const ts = TEMP_SEASONS[ctx.needs.level];
    if (it.seasons?.length && !it.seasons.some((x) => ts.includes(x))) s -= ['上衣', '外套', '洋裝連身'].includes(it.category) ? 0.4 : ['包包', '配件'].includes(it.category) ? 2 : 1.2;
    // 大熱天穿長袖上衣
    if (it.category === '上衣' && ctx.needs.level === 'hot' && it.sleeve === '長袖') s -= 0.8;
  } else if (it.seasons?.length && !it.seasons.includes(ctx.season)) s -= 1;
  // 雨天：雨靴優先，涼鞋、麂皮、帆布鞋避開；沒下雨就不推雨靴
  if (it.category === '鞋子') {
    if (RAIN_SHOES.has(it.subcategory)) s += ctx.rain || ctx.snow ? 1.2 : -4;
    else if (ctx.rain && (OPEN_SHOES.has(it.subcategory) || it.material === '麂皮')) s -= 1;
    else if (ctx.rain && it.subcategory === '帆布鞋') s -= 0.4;
    if (ctx.snow && (it.warmth || 2) >= 4) s += 0.6;
  }
  // 包包：草編、麂皮、帆布怕水，雨雪天不帶；草編包是夏天的，涼天也不帶
  if (it.category === '包包') {
    if ((ctx.rain || ctx.snow) && ['草編', '麂皮', '帆布'].includes(it.material)) s -= 2;
    if (it.material === '草編' && ctx.needs && ['cool', 'cold'].includes(ctx.needs.level)) s -= 1.5;
  }
  if (ctx.occasion && it.occasions?.includes(ctx.occasion)) s += 0.4;
  if (ctx.styles?.length && it.styles?.some((x) => ctx.styles.includes(x))) s += 0.6;
  if (it.lastWorn) {
    const days = (Date.now() - new Date(it.lastWorn).getTime()) / 864e5;
    if (days < 3) s -= 0.8; else if (days < 7) s -= 0.3;
  }
  if (it.favorite) s += 0.2;
  return s;
}

// 休閒襯衫多半敞開穿，裡面要有一件內搭（T 恤、背心）；上班、正式場合的一般襯衫扣起來穿，不用
const OPEN_SHIRTS = new Set(['古巴領短袖襯衫', '夏威夷襯衫', '格紋法蘭絨襯衫', '牛仔襯衫']);
const INNER_TOPS = new Set(['T恤', '長袖T恤', '背心', '印花T恤']);
function isOpenShirt(it, ctx) {
  if (it.category !== '上衣') return false;
  if (OPEN_SHIRTS.has(it.subcategory)) return true;
  return it.subcategory === '襯衫' && !['上班', '正式場合'].includes(ctx.occasion);
}
/** 幫敞開穿的襯衫挑內搭：素色、中性色優先；短袖襯衫配短袖；不要和襯衫同色。 */
function bestInner(shirt, tops) {
  const shortShirt = shirt.sleeve === '短袖' || /短袖|夏威夷/.test(shirt.subcategory || '');
  let best = null, bestVal = -Infinity;
  for (const t of tops) {
    if (t === shirt || !INNER_TOPS.has(t.subcategory)) continue;
    let v = t._fit;
    if (t.pattern && t.pattern !== '素色') v -= shirt.pattern && shirt.pattern !== '素色' ? 2.5 : 1.2;
    if (shortShirt && (t.sleeve === '長袖' || t.subcategory === '長袖T恤')) v -= 1.5;
    if (NEUTRALS.has(colorName(t))) v += 0.5;
    if (colorName(t) && colorName(t) === colorName(shirt)) v -= 0.6;
    if (v > bestVal) { bestVal = v; best = t; }
  }
  return best;
}

/** 整套的和諧度，同時產生理由。 */
function outfitScore(items, ctx) {
  let s = items.reduce((a, it) => a + it._fit, 0);
  const reasons = [];
  // 顏色
  const main = items.filter((i) => i.category !== '配件' && i.category !== '內衣').map((i) => i.colors?.[0]).filter(Boolean);
  const accents = main.filter((c) => !NEUTRALS.has(c.name));
  const accentNames = [...new Set(accents.map((c) => c.name))];
  const earth = main.filter((c) => EARTH.has(c.name) && c.name !== '白' && c.name !== '米白').length;
  if (main.length >= 3 && main.every((c) => EARTH.has(c.name)) && earth >= 2) { s += 0.7; reasons.push('大地色系，溫和有質感'); }
  else if (!accentNames.length) { s += 0.6; reasons.push('全身中性色，好搭不出錯'); }
  else if (accentNames.length === 1) { s += 0.8; reasons.push(`中性色打底，${accentNames[0]}色當重點`); }
  else if (accentNames.length === 2) {
    const d = Math.abs(hueOf(accents[0].name, accents[0].hex) - hueOf(accents[1].name, accents[1].hex));
    const diff = Math.min(d, 360 - d);
    if (diff < 45) { s += 0.4; reasons.push(`${accentNames.join('、')}是相近色，很協調`); }
    else if (diff > 150) { s += 0.1; reasons.push(`${accentNames.join('、')}撞色，比較有個性`); }
    else s -= 0.6;
  } else s -= 1.5 * (accentNames.length - 2);
  // 花紋
  const patterned = items.filter((i) => i.pattern && i.pattern !== '素色' && i.category !== '配件');
  if (patterned.length > 1) s -= 1.2 * (patterned.length - 1);
  else if (patterned.length === 1) reasons.push(`只有${patterned[0].subcategory || patterned[0].name}有${patterned[0].pattern}，其他素色襯托`);
  // 風格
  const styleCount = new Map();
  for (const it of items) for (const st of it.styles || []) styleCount.set(st, (styleCount.get(st) || 0) + 1);
  const top = [...styleCount.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 2) { s += 0.3 * (top[1] - 1); reasons.push(`整體是${top[0]}風`); }
  const all = new Set(styleCount.keys());
  for (const [a, b] of CLASH) if (all.has(a) && all.has(b)) s -= 1;
  // 顏色進階：同色系深淺、上淺下深、鞋子和上衣同色呼應、黑配海軍藍
  const topIt = items.find((i) => i.category === '上衣' && !i.baseLayer);
  const botIt = items.find((i) => i.category === '下身');
  const shoeIt = items.find((i) => i.category === '鞋子');
  const Lof = (it) => { const c = it?.colors?.[0]; return c ? rgbToLab(hexToRgb(c.hex || PALETTE[c.name] || '#888888'))[0] : null; };
  if (accentNames.length === 2) {
    const d = Math.abs(hueOf(accents[0].name, accents[0].hex) - hueOf(accents[1].name, accents[1].hex));
    const dl = Math.abs(rgbToLab(hexToRgb(accents[0].hex || PALETTE[accents[0].name] || '#888888'))[0] - rgbToLab(hexToRgb(accents[1].hex || PALETTE[accents[1].name] || '#888888'))[0]);
    if (Math.min(d, 360 - d) < 30 && dl >= 18) { s += 0.25; reasons.push('同色系一深一淺，有層次'); }
  }
  if (topIt && botIt) {
    const lt = Lof(topIt), lb = Lof(botIt);
    if (lt != null && lb != null && lt - lb >= 35) { s += 0.15; reasons.push('上淺下深，重心穩、顯高'); }
  }
  const mainNames = new Set(main.map((c) => c.name));
  if (mainNames.has('黑') && mainNames.has('海軍藍')) s -= 0.3; // 黑和海軍藍太接近，看起來像配錯
  const cn = (it) => it?.colors?.[0]?.name;
  if (shoeIt && topIt && cn(shoeIt) && cn(shoeIt) === cn(topIt) && !['黑', '白'].includes(cn(shoeIt))) {
    s += 0.2; reasons.push(`鞋子和上衣同是${cn(shoeIt)}色，前後呼應`);
  }
  // 版型比例（上寬下窄、上窄下寬、長版蓋住短褲…）
  const pr = proportionScore(items);
  s += pr.value; if (pr.reason) reasons.push(pr.reason);
  // 品項之間合不合（帽T 配什麼外套、羅莉塔裙配什麼上衣…）
  for (const [v, why] of pairRules(items)) { s += v; if (why) reasons.push(why); }
  // 正式度落差（例如西裝外套配拖鞋）
  const forms = items.filter((i) => i.category !== '配件').map((i) => i.formality || 2);
  const spread = Math.max(...forms) - Math.min(...forms);
  if (spread >= 3) s -= 1.2; else if (spread >= 2) s -= 0.4;
  // 天氣
  if (ctx.needs) {
    const outer = items.find((i) => i.category === '外套');
    if (ctx.needs.outer === 'yes' && !outer) s -= 2;
    if (ctx.needs.outer === 'no' && outer && !ctx.swing) s -= 1.5;
    if (ctx.swing && !outer) s -= 1.5;
    if (outer && ctx.swing) reasons.push(`早晚溫差大（${ctx.swing.lo}～${ctx.swing.hi}°C），帶件${outer.subcategory || outer.name}好穿脫`);
    else if (outer && ctx.needs.outer !== 'no') reasons.push(`${ctx.needs.text}，加上${outer.subcategory || outer.name}`);
    else if (!outer) reasons.push(`${ctx.needs.text}，不用外套`);
    const shoe = items.find((i) => i.category === '鞋子');
    if ((ctx.rain || ctx.snow) && shoe && (RAIN_SHOES.has(shoe.subcategory) || (ctx.snow && (shoe.warmth || 2) >= 4))) reasons.push(`${ctx.snow ? '下雪' : '下雨'}，穿${shoe.subcategory}`);
    const base = items.find((i) => i.baseLayer);
    if (base) reasons.push(`裡面加一件${base.subcategory || '發熱衣'}保暖`);
  }
  return { score: s, reasons };
}

// ---------- 版型比例 ----------
// 上下身一寬一窄最平衡；都寬鬆只有街頭、運動風是刻意的 oversized；長版上衣會把短褲短裙蓋掉；
// 短版外套裡穿長版上衣，下襬會露一截
const RELAXED_STYLES = new Set(['街頭', '運動', '工裝', '機能']);
function proportionScore(items) {
  const top = items.find((i) => i.category === '上衣' && !i.baseLayer);
  const bot = items.find((i) => i.category === '下身');
  const outer = items.find((i) => i.category === '外套');
  let value = 0, reason = null;
  if (top && bot && top.fitType && bot.fitType) {
    const relaxed = [top, bot].every((i) => (i.styles || []).some((st) => RELAXED_STYLES.has(st)));
    if (top.fitType === '寬鬆' && bot.fitType === '合身') { value += 0.4; reason = '上寬下窄，比例俐落'; }
    else if ((top.fitType === '合身' || top.length === '短版') && bot.fitType === '寬鬆') { value += 0.4; reason = '上身收、下身寬，腿看起來比較長'; }
    else if (top.fitType === '寬鬆' && bot.fitType === '寬鬆' && bot.length !== '短') {
      if (relaxed) { value += 0.1; reason = '寬鬆上衣配寬版下身，街頭的 oversized 穿法'; } else value -= 0.5;
    }
  }
  if (top && bot) {
    if (top.length === '長版' && bot.length === '短') value -= 0.5;
    if (top.length === '短版' && bot.length === '長') { value += 0.2; reason ||= '短版上衣配長褲／長裙，腰線高'; }
  }
  if (outer && top) {
    if (outer.length === '短版' && top.length === '長版') value -= 0.4;
    if (outer.fitType === '合身' && top.fitType === '寬鬆') value -= 0.4; // 寬鬆的上衣塞進合身外套會鼓起來
  }
  return { value, reason };
}

// ---------- 品項搭配 ----------
// [一邊的品項, 另一邊的品項, 分數, 理由（{a}{b} 換成品項名）]
const PAIR_RULES = [
  [['帽T'], ['牛仔外套', '棒球外套', '飛行外套', '教練外套', '皮衣外套', '大衣', '風衣', '派克大衣', '羽絨外套'], 0.3, '帽T 疊{b}，帽子翻出來有層次'],
  [['帽T', '大學T'], ['西裝外套'], -0.6, null],
  [['帽T', '大學T', '毛衣', '高領毛衣'], ['針織外套'], -0.3, null], // 厚上衣塞進針織外套會鼓
  [['襯衫', '牛津襯衫', '高領上衣', '高領毛衣', '女衫'], ['西裝外套', '大衣', '風衣'], 0.3, '{a}配{b}，簡潔俐落'],
  [['T恤', '長袖T恤'], ['西裝外套'], 0.15, 'T恤配西裝外套，正式裡帶點隨性'],
  [['毛衣', '高領毛衣'], ['大衣', '派克大衣'], 0.2, '{a}外面加{b}，冬天經典的組合'],
  [['西裝褲', '窄裙'], ['帽T', '球衣', '運動上衣'], -0.5, null],
  [['運動長褲', '棉質運動褲'], ['襯衫', '牛津襯衫', '女衫', '荷葉邊蕾絲襯衫', '馬甲上衣'], -0.4, null],
  [['羅莉塔裙', '蛋糕裙'], ['T恤', '印花T恤', '帽T', '大學T', '球衣', '運動上衣', 'POLO衫'], -0.6, null],
  [['羅莉塔裙', '蛋糕裙'], ['女衫', '荷葉邊蕾絲襯衫', '毛衣', '馬甲上衣', '針織背心', '襯衫', '水手領上衣', '露肩上衣'], 0.3, '{a}配{b}，風格一致'],
  [['西裝褲', '窄裙', '西裝外套'], ['夾腳拖', '拖鞋', '老爹鞋'], -0.6, null],
  [['短褲', '牛仔短褲'], ['長靴'], -0.3, null],
];
function pairRules(items) {
  const subs = items.map((i) => i.subcategory).filter(Boolean);
  const out = [];
  for (const [A, B, v, why] of PAIR_RULES) {
    const a = subs.find((x) => A.includes(x)), b = subs.find((x) => B.includes(x) && x !== a);
    if (a && b) out.push([v, why && why.replace('{a}', a).replace('{b}', b)]);
  }
  return out;
}

// 理由最多 4 條：天氣（下雨、要不要外套）最重要，風格最次要
const REASON_RANK = [/下雨|下雪/, /°C/, /敞開穿/, /比例|腿|腰線|oversized/, /打底|中性色|大地色|相近色|撞色/, /層次|俐落|經典|一致|隨性/, /喜歡過|常穿/, /同色系|上淺下深|前後呼應/, /素色襯托/, /保暖/, /風$/];
function topReasons(list) {
  const rank = (r) => { const i = REASON_RANK.findIndex((re) => re.test(r)); return i < 0 ? 99 : i; };
  const keep = new Set([...new Set(list)].sort((a, b) => rank(a) - rank(b)).slice(0, 4));
  return [...new Set(list)].filter((r) => keep.has(r));
}

// 同一批裡重複出現時的扣分權重（看得最清楚的單品最重）（指定要穿的那件每套都有，不影響排序）
const REPEAT_W = { 上衣: 1.4, 洋裝連身: 1.6, 下身: 1.0, 外套: 0.8, 鞋子: 0.45, 包包: 0.25, 配件: 0.25, 內衣: 0 };

function topK(list, k) { return [...list].sort((a, b) => b._fit - a._fit).slice(0, k); }

/**
 * @param items 衣櫃裡的衣物
 * @param {{ temp?: number, range?: [number, number], occasion?: string, styles?: string[], anchorId?: string, count?: number, date?: Date, rain?: boolean, snow?: boolean }} opt
 *   range：今天白天的體感最低／最高溫，溫差大時會配一件好穿脫的外套
 *   avoid：「換一批」前已經給過的組合（itemIds 陣列），盡量不重複
 */
export function suggestOutfits(items, opt = {}) {
  // 「換一批」：給每件衣服一點隨機分數，組合就會不一樣（同一個 seed 結果固定）
  let st = (opt.seed || 0) * 2654435761 >>> 0;
  const rand = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ctx = {
    occasion: opt.occasion || '日常',
    styles: opt.styles || [],
    season: seasonOf(opt.date),
    needs: weatherNeeds(opt.temp),
    rain: !!opt.rain,
    snow: !!opt.snow,
  };
  ctx.swing = swingOf(opt.range, ctx.needs);
  // opt.skip：這次不要配的類別（例如鞋子、包包）；指定「一定要穿」的那件不受影響
  const skip = opt.skip || [];
  const usable = items.filter((i) => !i.archived && !i.laundry && (!skip.includes(i.category) || i.id === opt.anchorId) && (i.category !== '內衣' || i.visible || i.baseLayer))
    .map((i) => ({ ...i, _fit: itemFit(i, ctx) + (opt.seed ? (rand() - 0.5) * 1.2 : 0) }));
  const anchor = opt.anchorId ? usable.find((i) => i.id === opt.anchorId) : null;
  const byId = new Map(usable.map((i) => [i.id, i]));
  const pick = (cat, k, filter = () => true) => {
    const list = usable.filter((i) => i.category === cat && filter(i));
    if (anchor && anchor.category === cat && filter(anchor)) return [anchor];
    return topK(list, k);
  };

  const tops = pick('上衣', 7);
  const bottoms = pick('下身', 6);
  const dresses = pick('洋裝連身', 5);
  const shoes = pick('鞋子', 4);
  const outers = ctx.needs?.outer === 'no' && !ctx.swing ? [] : pick('外套', 4);
  const bags = pick('包包', 3);
  const bases = ctx.needs?.base ? pick('內衣', 2, (i) => i.baseLayer) : [];
  const sportBras = ctx.occasion === '運動' ? pick('內衣', 2, (i) => i.visible) : [];

  const cores = [];
  const allTops = usable.filter((i) => i.category === '上衣');
  for (const t of tops) {
    // 敞開穿的襯衫自動配內搭（衣櫃裡沒有適合的 T 恤就單穿）
    const inner = isOpenShirt(t, ctx) ? bestInner(t, allTops) : null;
    for (const b of bottoms) cores.push(inner ? [inner, t, b] : [t, b]);
  }
  for (const d of dresses) cores.push([d]);
  for (const sb of sportBras) for (const b of bottoms) cores.push([sb, b]);

  const candidates = [];
  const outerChoices = ctx.needs?.outer === 'yes' || (ctx.swing && outers.length) ? outers : [null, ...outers];
  for (const core of cores) {
    for (const o of outerChoices.length ? outerChoices : [null]) {
      for (const sh of shoes.length ? shoes : [null]) {
        const set = [...core, o, sh].filter(Boolean);
        if (bases[0]) set.push(bases[0]);
        if (anchor && !set.includes(anchor)) continue;
        const { score, reasons } = outfitScore(set, ctx);
        const shirt = core.length === 3 && core[1].category === '上衣' ? core[1] : null;
        if (shirt) reasons.push(`${shirt.subcategory}敞開穿，裡面搭${colorName(core[0]) ? colorName(core[0]).replace(/色$/, '') + '色' : ''}${core[0].subcategory}`);
        const pref = prefBonus(set, opt.prefs);
        if (pref.reason) reasons.push(pref.reason);
        candidates.push({ set, score: score + pref.value, reasons });
      }
    }
  }
  if (anchor && anchor.category === '包包') for (const c of candidates) c.set.push(anchor);
  if (anchor && anchor.category === '配件') for (const c of candidates) c.set.push(anchor);

  // 挑出多套：分數高、而且和已選的不要太像。
  // 重複的單品依類別扣分：同一件上衣、下身一直出現最明顯，鞋子、包包重複比較沒關係。
  // 「換一批」時 opt.avoid 帶著剛剛給過的組合：一模一樣的不再給，剛出現過的單品少用一點。
  candidates.sort((a, b) => b.score - a.score);
  const coreKey = (ids) => ids.filter((id) => !['包包', '配件'].includes(byId.get(id)?.category)).sort().join(',');
  const avoid = (opt.avoid || []).filter(Array.isArray);
  const shownKeys = new Set(avoid.map(coreKey));
  // 同品項、同顏色的兩件（例如兩件炭灰 T 恤）看起來一樣，重複也照算
  const look = (i) => `${i.category}|${i.subcategory}|${colorName(i)}`;
  const shown = new Map();
  for (const ids of avoid) for (const id of ids) { const i = byId.get(id); if (i) shown.set(look(i), (shown.get(look(i)) || 0) + 1); }
  let pool = candidates.filter((c) => !shownKeys.has(coreKey(c.set.map((i) => i.id))));
  if (pool.length < (opt.count || 4)) pool = candidates; // 衣櫃太小，組合都給過了就重來
  // 為了不重複也不能挑太差的（例如大熱天配雨靴）：和最好的一套差太多就不要
  const floor = (pool[0]?.score ?? 0) - 2;
  pool = pool.filter((c) => c.score >= floor);
  const used = new Map();
  const repeatCost = (c) => c.set.reduce((a, i) => a + (REPEAT_W[i.category] ?? 0.5) * ((used.get(look(i)) || 0) * 1.3 + Math.min(shown.get(look(i)) || 0, 3) * 0.45), 0);
  const chosen = [];
  const want = opt.count || 4;
  while (chosen.length < want && pool.length) {
    let best = null, bestVal = -Infinity;
    for (const c of pool.slice(0, 3000)) {
      const val = c.score - repeatCost(c);
      if (val > bestVal) { bestVal = val; best = c; }
    }
    if (!best) break;
    chosen.push(best);
    for (const i of best.set) used.set(look(i), (used.get(look(i)) || 0) + 1);
    pool.splice(pool.indexOf(best), 1);
  }

  // 每套配一個包包：適合今天（季節、場合）、正式度接近、顏色和鞋子或身上某件呼應（或是中性色）
  return chosen.map((c) => {
    const set = [...c.set];
    const reasons = [...c.reasons];
    if (!set.some((i) => i.category === '包包') && bags.length) {
      const f = set.reduce((a, i) => a + (i.formality || 2), 0) / set.length;
      const shoe = set.find((i) => i.category === '鞋子');
      const worn = new Set(set.map(colorName).filter(Boolean));
      const accents = new Set([...worn].filter((n) => !NEUTRALS.has(n)));
      const bagScore = (b) => {
        const n = colorName(b);
        let v = b._fit - Math.abs((b.formality || 2) - f) * 0.6;
        if (shoe && n && n === colorName(shoe)) v += 0.8;
        else if (worn.has(n)) v += 0.5;
        else if (NEUTRALS.has(n)) v += 0.3;
        else if (accents.size) v -= 0.6; // 身上已經有亮色，再來一個不同的亮色包包太雜
        return v;
      };
      const bag = [...bags].sort((a, b) => bagScore(b) - bagScore(a))[0];
      // 實在不搭（例如只有草編包卻是冬天）就不配包包
      if (bagScore(bag) > -1.5) {
        set.push(bag);
        if (shoe && colorName(bag) && colorName(bag) === colorName(shoe)) reasons.push(`${bag.subcategory || '包包'}和鞋子同是${colorName(bag).replace(/色$/, '')}色，前後呼應`);
      }
    }
    return {
      itemIds: set.map((i) => i.id),
      score: +c.score.toFixed(2),
      reasons: topReasons(reasons),
    };
  });
}

// ---------- 該洗了 ----------
// 上次洗完（washedAt）之後穿了幾次；到了這個次數就提醒標成待洗。鞋子、包包、配件不提醒。
// 預設：外套 3 次、其他穿 1 次就洗；設定頁可以照類別改（rules = { 外套: 5, ... }）
export const WASH_DEFAULT = { 上衣: 1, 下身: 1, 洋裝連身: 1, 外套: 3, 內衣: 1 };
export function cleanWashRules(r) {
  const out = {};
  for (const k of Object.keys(WASH_DEFAULT)) {
    const n = Math.round(Number(r?.[k]));
    if (n >= 1 && n <= 30) out[k] = n;
  }
  return out;
}
export const washRules = (r) => ({ ...WASH_DEFAULT, ...cleanWashRules(r) });
export const washAfter = (it, rules) => washRules(rules)[it.category] ?? null;
export function wearsSinceWash(it, wears) {
  return wears.filter((w) => w.itemIds.includes(it.id) && (!it.washedAt || w.date > it.washedAt)).length;
}
/** 這幾件裡面該洗了的（還沒標成待洗、穿的次數到了） */
export function laundryDue(items, wears, rules) {
  return items.filter((it) => !it.laundry && washAfter(it, rules) && wearsSinceWash(it, wears) >= washAfter(it, rules));
}

// ---------- 學習偏好 ----------
// 從「喜歡／跳過」和實際穿過的紀錄學：哪幾件常一起出現、哪些組合不喜歡。
// 以「兩件一組」為單位記分（上衣 A 配褲子 B），比單件更能抓到品味；單件只給一點點分數。
const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
const squash = (x, k) => Math.tanh(x / k) * k;

/**
 * @param feedback [{ itemIds, v: 1 | -1 }]（v=1 喜歡、-1 跳過）
 * @param wears [{ itemIds }] 穿著紀錄（比按讚更可靠，但權重低一點，因為有時只是沒得選）
 */
export function buildPrefs(feedback = [], wears = []) {
  const item = new Map(), pair = new Map(), exact = new Map();
  const add = (ids, wi, wp) => {
    for (const id of ids) item.set(id, (item.get(id) || 0) + wi);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pair.set(pairKey(ids[i], ids[j]), (pair.get(pairKey(ids[i], ids[j])) || 0) + wp);
  };
  for (const f of feedback) {
    add(f.itemIds, f.v > 0 ? 0.25 : -0.1, f.v > 0 ? 0.6 : -0.8);
    exact.set([...f.itemIds].sort().join(','), f.v);
  }
  for (const w of wears.slice(0, 200)) add(w.itemIds, 0.1, 0.35);
  return { item, pair, exact, size: feedback.length + wears.length };
}

function prefBonus(set, prefs) {
  if (!prefs?.size) return { value: 0 };
  const ids = set.map((i) => i.id);
  // 明確跳過的同一套：幾乎不再推
  if (prefs.exact.get([...ids].sort().join(',')) === -1) return { value: -6 };
  let pv = 0, iv = 0;
  for (let i = 0; i < ids.length; i++) {
    iv += prefs.item.get(ids[i]) || 0;
    for (let j = i + 1; j < ids.length; j++) pv += prefs.pair.get(pairKey(ids[i], ids[j])) || 0;
  }
  const value = squash(pv, 2) + squash(iv, 0.8);
  // 至少有四組「兩件一起」被喜歡或常穿過，才說「很像」（只共用一條牛仔褲不算）
  return { value, reason: pv >= 2.4 ? '和你喜歡過、常穿的搭配很像' : null };
}

// ---------- 旅行打包 ----------
const TOP_LIKE = new Set(['上衣', '洋裝連身']);
/**
 * 依每天的天氣排出行程穿搭，盡量重複利用同幾件（行李越少越好），同一件上衣不連穿、最多穿兩天。
 * @param days [{ date, temp, rain, snow }]
 * @returns {{ days: [{ date, temp, rain, snow, itemIds, reasons }], itemIds: string[], extras: string[] }}
 */
export function planTrip(items, { days = [], occasion = '旅行', prefs = null } = {}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const uses = new Map();
  const plan = [];
  for (const [k, d] of days.slice(0, 21).entries()) {
    const cands = suggestOutfits(items, { temp: d.temp, rain: d.rain, snow: d.snow, occasion, count: 10, seed: k + 1, prefs });
    const prev = plan[plan.length - 1];
    let best = null, bestVal = -Infinity;
    for (const c of cands) {
      let v = c.score;
      for (const id of c.itemIds) {
        const it = byId.get(id);
        const n = uses.get(id) || 0;
        if (!n) v -= it.category === '包包' ? 0.4 : 1; // 多帶一件的代價
        if (TOP_LIKE.has(it.category)) {
          if (prev?.itemIds.includes(id)) v -= 3; // 不連穿
          if (n >= 2) v -= 2 * (n - 1);
        }
      }
      if (v > bestVal) { bestVal = v; best = c; }
    }
    if (!best) { plan.push({ ...d, itemIds: [], reasons: [] }); continue; }
    for (const id of best.itemIds) uses.set(id, (uses.get(id) || 0) + 1);
    plan.push({ ...d, itemIds: best.itemIds, reasons: best.reasons.slice(0, 2) });
  }
  const n = days.length;
  const temps = days.map((d) => d.temp).filter((x) => x != null);
  const extras = [];
  if (n) extras.push(`內衣褲 × ${n}`, `襪子 × ${n}`, '睡衣');
  if (days.some((d) => d.rain)) extras.push('雨傘或輕便雨衣');
  if (days.some((d) => d.snow) || (temps.length && Math.min(...temps) < 8)) extras.push('毛帽、圍巾、手套');
  if (temps.length && Math.max(...temps) >= 27) extras.push('防曬乳、太陽眼鏡');
  if (temps.length && Math.max(...temps) - Math.min(...temps) >= 8) extras.push('溫差大：帶一件好穿脫的薄外套');
  return { days: plan, itemIds: [...uses.keys()], extras };
}

/**
 * 一週穿搭：每天依當天天氣和行程（場合）排一套，整週盡量不重複。
 * 和旅行打包相反：在家衣服都在，重點是每天不一樣，而不是少帶幾件。
 * @param days [{ date, temp, range, rain, snow, occasion }]
 */
export function planWeek(items, { days = [], prefs = null } = {}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const uses = new Map();
  const plan = [];
  const WEEK_W = { 上衣: 2.5, 洋裝連身: 2.5, 下身: 0.9, 外套: 0.3, 鞋子: 0.25, 包包: 0.15 };
  for (const [k, d] of days.slice(0, 14).entries()) {
    const cands = suggestOutfits(items, {
      temp: d.temp, range: d.range, rain: d.rain, snow: d.snow, occasion: d.occasion || '日常',
      count: 10, seed: k + 1, prefs, date: d.date ? new Date(d.date + 'T12:00:00') : undefined,
    });
    const prev = plan[plan.length - 1];
    let best = null, bestVal = -Infinity;
    for (const c of cands) {
      let v = c.score;
      for (const id of c.itemIds) {
        const it = byId.get(id);
        v -= (WEEK_W[it?.category] ?? 0) * (uses.get(id) || 0);
        if (it?.category === '下身' && prev?.itemIds.includes(id)) v -= 0.8; // 褲子不連兩天
      }
      if (v > bestVal) { bestVal = v; best = c; }
    }
    if (!best) { plan.push({ ...d, itemIds: [], reasons: [] }); continue; }
    for (const id of best.itemIds) uses.set(id, (uses.get(id) || 0) + 1);
    plan.push({ ...d, itemIds: best.itemIds, reasons: best.reasons.slice(0, 2) });
  }
  return { days: plan };
}

/** 衣櫃缺什麼：給「建議添購」用。 */
export function wardrobeGaps(items) {
  const has = (cat, f = () => true) => items.some((i) => !i.archived && i.category === cat && f(i));
  const gaps = [];
  if (!has('鞋子')) gaps.push('還沒有鞋子：加一雙百搭的白色休閒鞋，能配大部分穿搭');
  if (!has('外套')) gaps.push('還沒有外套：涼天時推薦不了完整穿搭');
  if (!has('下身')) gaps.push('還沒有褲子或裙子');
  if (has('上衣') && !items.some((i) => i.category === '上衣' && NEUTRALS.has(i.colors?.[0]?.name))) gaps.push('上衣都是亮色：一件白或黑的素T最好搭');
  if (!has('外套', (i) => (i.warmth || 0) >= 4)) gaps.push('缺少保暖外套：低於 12°C 時不夠暖');
  return gaps;
}

// ---------- 想買清單 ----------
const SEASON_MONTH = { 春: 3, 夏: 6, 秋: 9, 冬: 0 };
/**
 * 想買的這件跟衣櫃搭不搭：用它當「一定要穿」排出穿搭（季節不對時用它適合的季節），
 * 回傳搭得上的衣物、排得出幾套、前幾套的內容，以及它會補上的衣櫃缺口。
 */
export function wishMatches(owned, wish, { prefs = null, now = new Date() } = {}) {
  const fits = !wish.seasons?.length || wish.seasons.includes(seasonOf(now));
  const date = fits ? now : new Date(now.getFullYear(), SEASON_MONTH[wish.seasons[0]] ?? now.getMonth(), 15);
  const all = [...owned, { ...wish, laundry: false, archived: false }];
  const MAX = 12;
  const outfits = suggestOutfits(all, { anchorId: wish.id, occasion: wish.occasions?.[0] || '日常', date, count: MAX, prefs })
    .filter((o) => o.itemIds.includes(wish.id));
  const partners = [...new Set(outfits.flatMap((o) => o.itemIds))].filter((id) => id !== wish.id);
  const after = new Set(wardrobeGaps(all));
  return {
    count: outfits.length,
    more: outfits.length >= MAX,
    partners,
    outfits: outfits.slice(0, 4),
    fills: wardrobeGaps(owned).filter((g) => !after.has(g)),
    season: fits ? null : wish.seasons[0],
  };
}
