// 屬性辨識：對去背後的衣物算一次 FashionSigLIP 向量，再拿來比對品項、花紋、材質、風格、袖長、顏色。
// 顏色同時用兩種方法：像素 k-means 量色（準確的色碼）＋ SigLIP 判斷色名（比較不怕室內黃光偏色）。
import sharp from 'sharp';
import { embedImageBuffer, rank } from './siglip.js';
import { measureColors, PALETTE, rgbToLab } from '../colors.js';

import { SUBCATEGORIES, PATTERNS, MATERIALS, STYLES, SLEEVES, occasionsFor } from './taxonomy.js';

// 格紋、條紋的深色常被量成好幾塊（黑、炭灰、灰），各自都比白色少，加起來其實是主色。
// 第一名是淺色、深色加起來明顯比它多時，把深色併成一個
const LIGHT_NEUTRAL = ['白', '米白', '淺灰', '銀'], DARK_NEUTRAL = ['黑', '炭灰', '深灰', '灰'];
function mergeDarks(colors) {
  if (!colors.length) return colors;
  const darks = colors.filter((c) => DARK_NEUTRAL.includes(c.name));
  const sum = darks.reduce((n, c) => n + c.share, 0);
  // 第一名是淺色：深色加起來要明顯比它多；第一名是深色：還要有淺色的線條或蕾絲（格紋），純深色的衣服不動
  const hasLight = colors.some((c) => LIGHT_NEUTRAL.includes(c.name) && c.share >= 0.1);
  // 只有一塊深色：不用併，但格紋這類（深色＋淺色線條）一樣標起來，讓後面判斷是不是咖啡色系
  if (darks.length < 2) return DARK_NEUTRAL.includes(colors[0].name) && hasLight ? [{ ...colors[0], merged: true }, ...colors.slice(1)] : colors;
  if (LIGHT_NEUTRAL.includes(colors[0].name) ? sum < colors[0].share * 1.3 : !(DARK_NEUTRAL.includes(colors[0].name) && hasLight)) return colors;
  return [{ ...darks[0], share: Math.round(sum * 100) / 100, merged: true }, ...colors.filter((c) => !darks.includes(c))];
}
const hexToRgbArr = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const COLOR_EN = {
  黑: 'black', 炭灰: 'charcoal gray', 灰: 'gray', 淺灰: 'light gray', 白: 'white', 米白: 'cream off-white', 奶茶: 'milk tea beige',
  卡其: 'khaki', 駝色: 'camel tan', 咖啡: 'brown', 深咖啡: 'dark brown', 酒紅: 'burgundy wine red', 紅: 'red', 磚紅: 'rust brick red',
  粉紅: 'pink', 淺粉: 'pale pink', 橘: 'orange', 黃: 'yellow', 芥末黃: 'mustard yellow', 橄欖綠: 'olive green', 墨綠: 'dark forest green',
  綠: 'green', 薄荷綠: 'mint green', 灰綠: 'sage green', 淺藍: 'light blue', 牛仔藍: 'denim blue', 藍: 'blue', 海軍藍: 'navy blue',
  紫: 'purple', 薰衣草紫: 'lavender', 灰紫: 'mauve gray purple', 金: 'gold', 銀: 'silver',
};
const COLOR_OPTIONS = Object.entries(COLOR_EN).map(([zh, en]) => ({ text: `a ${en} garment`, zh }));
const PATTERN_OPTIONS = PATTERNS.map((p) => ({ ...p, text: `clothing with ${p.text}` }));
const MATERIAL_OPTIONS = MATERIALS.map((m) => ({ ...m, text: `clothing made of ${m.text}` }));
const STYLE_OPTIONS = STYLES.map((s) => ({ ...s, text: `${s.text} fashion style` }));
const SLEEVE_OPTIONS = SLEEVES.map((s) => ({ ...s, text: `a top with ${s.text}` }));
const HAS_SLEEVES = new Set(['上衣', '外套', '洋裝連身']);
// 高領：整件衣服看不太出領口，只看最上面一段再比一次（衣架掛著、領子折下來時常被當成一般 T 恤）
const NECK_OPTIONS = [
  { text: 'the neckline of a turtleneck top with a tall folded collar around the neck', zh: 'high' },
  { text: 'the neckline of a mock neck top with a short stand-up collar', zh: 'high' },
  { text: 'the round crew neckline of a t-shirt', zh: 'low' },
  { text: 'a v-neck neckline', zh: 'low' },
  { text: 'a button shirt collar', zh: 'low' },
  { text: 'a hood', zh: 'low' },
];
const HIGH_NECK = { T恤: '高領上衣', 長袖T恤: '高領上衣', 發熱衣: '高領發熱衣' };
const NECK_MIN = Number(process.env.NECK_MIN || 0.6);

// 一字領（平肩）：去背圖看不出來（肩膀被切掉了），要看穿在身上的原照有沒有露出兩邊肩膀。
// 測試照片裡一般領口最高被判到 0.52，所以門檻抓 0.65，而且要明顯比「有蓋住肩膀」高
const SHOULDER_OPTIONS = [
  { text: 'a photo of a person wearing an off-the-shoulder top with bare shoulders', zh: '一字領' },
  { text: 'a photo of a person wearing a top that covers the shoulders', zh: 'covered' },
  { text: 'a photo of a folded garment laid flat', zh: 'flat' },
];
const OFF_SHOULDER_MIN = Number(process.env.OFF_SHOULDER_MIN || 0.65);
/** 穿在身上的原照（contextJpeg）→ '一字領' 或 null */
export async function necklineFromContext(contextJpeg) {
  const img = await sharp(contextJpeg).resize(448, 448, { fit: 'contain', background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
  const r = await rank(await embedImageBuffer(img), SHOULDER_OPTIONS);
  const p = (zh) => r.find((x) => x.zh === zh)?.p || 0;
  return p('一字領') >= OFF_SHOULDER_MIN && p('一字領') > p('covered') * 2 ? '一字領' : null;
}

/** 去背圖最上面約三分之一（領口）是高領的機率 */
async function highNeckProb(cutoutPng) {
  const trimmed = await sharp(cutoutPng).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  const { width, height } = trimmed.info;
  const top = await sharp(trimmed.data).extract({ left: Math.round(width * 0.2), top: 0, width: Math.max(1, Math.round(width * 0.6)), height: Math.max(1, Math.round(height * 0.35)) }).png().toBuffer();
  const r = await rank(await embedImageBuffer(await previewFor(top)), NECK_OPTIONS);
  return r.filter((x) => x.zh === 'high').reduce((a, x) => a + x.p, 0);
}

/** 去背圖鋪到底色上給 SigLIP 看：白底最像商品照，衣服本身很淺時改灰底。 */
async function previewFor(cutoutPng) {
  const { data } = await sharp(cutoutPng).ensureAlpha().resize(64, 64, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  let lum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    lum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; n++;
  }
  const bg = n && lum / n > 190 ? '#8c8c8c' : '#ffffff';
  return sharp(cutoutPng).flatten({ background: bg }).resize(448, 448, { fit: 'contain', background: bg }).jpeg({ quality: 90 }).toBuffer();
}

const colorWord = (name) => (name.length === 1 ? name + '色' : name);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * @param {object} p
 * @param {Buffer} p.cutoutPng 去背結果
 * @param {string} p.category 偵測到的類別
 * @param {Float32Array} [p.detVec] 偵測時原始裁切的向量（有的話一起參考，品項判斷更穩）
 */
// 花紋：SigLIP 容易把皺褶、陰影當成渲染，把鞋子的縫線當成刺繡，所以加一些常識檢查
const NO_PATTERN = { 鞋子: ['刺繡', '渲染', '蕾絲'], 配件: ['刺繡', '渲染'], 包包: ['刺繡', '渲染', '蕾絲'] };
function pickPattern(ranked, colors, category) {
  const shares = colors.map((c) => c.share);
  const multi = (n, min) => shares.filter((v) => v >= min).length >= n;
  for (const p of ranked.slice(0, 3)) {
    if (p.zh === '素色') return '素色';
    if (NO_PATTERN[category]?.includes(p.zh)) continue;
    // 蕾絲要夠確定：麻花針織、綁帶、荷葉邊常被說成蕾絲（真的蕾絲多在 0.55 以上）
    const need = { 渲染: 0.6, 刺繡: 0.5, 拼接: 0.5, 蕾絲: 0.55 }[p.zh] || 0.3;
    if (p.p < need) continue;
    // 渲染、拼接本身就是多種顏色；顏色幾乎單一時不可能是
    if (p.zh === '渲染' && !(multi(3, 0.1) && shares[0] < 0.6)) continue;
    if (p.zh === '拼接' && !multi(2, 0.2)) continue;
    return p.zh;
  }
  return '素色';
}

// 材質：每類衣物只從合理的材質裡選（SigLIP 會把反光的布說成金屬、把米色胸罩說成草編）
const FABRIC = ['棉', '丹寧', '針織', '羅紋', '毛呢', '皮革', '麂皮', '緞面', '雪紡', '亞麻', '機能布料', '燈芯絨', '絲絨', '粗花呢', '帆布', '聚酯纖維', '彈性布料', '刷毛', '蕾絲', '網紗'];
const MAT_OK = {
  內衣: ['棉', '蕾絲', '彈性布料', '機能布料', '緞面', '網紗', '聚酯纖維', '羅紋', '絲絨'],
  鞋子: ['皮革', '麂皮', '帆布', '橡膠', '機能布料', '草編', '絲絨', '緞面', '刷毛', '丹寧', '網紗'],
  包包: ['皮革', '麂皮', '帆布', '機能布料', '草編', '丹寧', '緞面', '絲絨', '聚酯纖維', '棉', '毛呢', '針織'],
};
function matFilter(category, subZh) {
  if (category === '配件') {
    if (/襪/.test(subZh)) return (m) => ['棉', '針織', '羅紋', '彈性布料', '機能布料', '刷毛', '蕾絲', '網紗'].includes(m);
    if (/帽/.test(subZh)) return (m) => m !== '金屬';
    return () => true;
  }
  if (category === '上衣') return (m) => FABRIC.includes(m) && !['皮革', '麂皮'].includes(m);
  const ok = MAT_OK[category] || FABRIC;
  return (m) => ok.includes(m);
}

// 沒有袖子的品項：袖子綁在前面的上衣（其實有長袖）不會是這些
// ---------- 版型（寬鬆／合身）和長度：穿搭推薦看上下身比例用 ----------
// 品項名稱就說明了的先用（寬褲、短裙…）；其他用 SigLIP 看去背圖，不夠確定就當「一般」。
// 上衣、外套的長度在去背圖上看不準（沒有身體可以比），只從品項判斷，使用者可以自己改
const FIT_OPTIONS = {
  上衣: [['寬鬆', 'an oversized loose-fitting baggy top'], ['一般', 'a regular fit top'], ['合身', 'a slim fitted tight top']],
  外套: [['寬鬆', 'an oversized loose-fitting jacket'], ['一般', 'a regular fit jacket'], ['合身', 'a slim fitted tailored jacket']],
  下身: [['寬鬆', 'wide-leg loose baggy trousers or a full flared skirt'], ['一般', 'straight-leg regular fit trousers or an a-line skirt'], ['合身', 'skinny slim-fit trousers or a tight pencil skirt']],
  洋裝連身: [['寬鬆', 'a loose flowy dress with a full skirt'], ['一般', 'a regular fit dress'], ['合身', 'a tight bodycon fitted dress']],
};
const LEN_OPTIONS = {
  下身: [['短', 'shorts or a mini skirt above the knee'], ['及膝', 'a knee-length skirt or bermuda shorts'], ['中長', 'a midi skirt or cropped trousers to mid-calf'], ['長', 'full-length trousers or a maxi skirt to the ankle']],
  洋裝連身: [['短', 'a short mini dress above the knee'], ['及膝', 'a knee-length dress'], ['中長', 'a midi dress to mid-calf'], ['長', 'a long maxi dress to the ankle']],
};
const FIT_BY_SUB = {
  寬褲: '寬鬆', 寬版牛仔褲: '寬鬆', 寬褲裙: '寬鬆', 工裝褲: '寬鬆', 紗裙: '寬鬆', 羅莉塔裙: '寬鬆', 蛋糕裙: '寬鬆', '羅莉塔 JSK': '寬鬆', '羅莉塔 OP': '寬鬆',
  窄管牛仔褲: '合身', 內搭褲: '合身', 窄裙: '合身', 貼身洋裝: '合身', 馬甲上衣: '合身', 發熱衣: '合身', 高領發熱衣: '合身',
};
const LEN_BY_SUB = {
  短版上衣: '短版', 大衣: '長版', 風衣: '長版', 派克大衣: '長版',
  短褲: '短', 牛仔短褲: '短', 短裙: '短', 網球裙: '短', 連身短褲: '短', 羅莉塔裙: '短',
  中長裙: '中長', 長裙: '長', 長洋裝: '長', 晚禮服: '長', 牛仔褲: '長', 窄管牛仔褲: '長', 寬版牛仔褲: '長', 刷破牛仔褲: '長',
  長褲: '長', 西裝褲: '長', 卡其褲: '長', 寬褲: '長', 棉質運動褲: '長', 運動長褲: '長', 縮口褲: '長', 內搭褲: '長',
};
export const FITS = ['寬鬆', '一般', '合身'];
export const LENGTHS = { 上衣: ['短版', '一般', '長版'], 外套: ['短版', '一般', '長版'], 下身: ['短', '及膝', '中長', '長'], 洋裝連身: ['短', '及膝', '中長', '長'] };

/** 版型和長度。vec＝去背圖的 SigLIP 向量（沒給就自己算） */
export async function fitAndLength({ cutoutPng, category, subcategory, vec = null, lengthSub = subcategory }) {
  if (!FIT_OPTIONS[category]) return {};
  vec ||= await embedImageBuffer(await previewFor(cutoutPng));
  const opts = (list) => list.map(([zh, text]) => ({ zh, text }));
  let fit = FIT_BY_SUB[subcategory];
  if (!fit) { const r = await rank(vec, opts(FIT_OPTIONS[category])); fit = r[0].p >= 0.5 ? r[0].zh : '一般'; }
  let length = LEN_BY_SUB[lengthSub];
  if (!length && LEN_OPTIONS[category]) { const r = await rank(vec, opts(LEN_OPTIONS[category])); length = r[0].p >= 0.5 ? r[0].zh : null; }
  if (!length && (category === '上衣' || category === '外套')) length = '一般';
  return { fitType: fit, ...(length && { length }) };
}

/** 去背圖 → 特徵向量（和 describeItem 用的一樣），用來認是不是同一件 */
export const itemVector = async (cutoutPng) => embedImageBuffer(await previewFor(cutoutPng));

const SLEEVELESS_SUBS = new Set(['背心', '細肩帶上衣', '平口上衣', '馬甲上衣', '針織背心', '短版上衣', '連身衣']);

// 一層一層荷葉邊的裙子（蛋糕裙）：另外單獨問。照片裡裙頭常被上衣蓋住，只叫「羅莉塔裙」的話
// 商品圖會自己補出馬甲腰、層次全不見。只用一種問法會漏（0.52～0.65）、也會把百褶裙認錯（0.90），
// 兩種問法都過才算：實測 6 條蛋糕裙全認得，其他 8 條裙子都不會誤認
const zhText = (list) => list.map(([zh, text]) => ({ zh, text }));
const TIER_ASK = [
  [zhText([['層次', 'a tiered skirt with stacked ruffle layers'], ['一般', 'a plain single-layer skirt'], ['百褶', 'a pleated skirt']]), 0.4],
  [zhText([['層次', 'a skirt with ruffle tiers and lace edges'], ['馬甲腰', 'a flared skirt with a corset waist'], ['百褶', 'a pleated skirt'], ['一般', 'a plain mini skirt']]), 0.9],
];
export async function isTiered(vec) {
  for (const [options, min] of TIER_ASK) if ((await rank(vec, options)).find((r) => r.zh === '層次').p < min) return false;
  return true;
}

export async function describeItem({ cutoutPng, category, detVec = null, tiedSleeves = false }) {
  const vec = await embedImageBuffer(await previewFor(cutoutPng));
  // 發熱衣這類打底衣，偵測時常被當成上衣：上衣也一起比，贏了就改歸內衣（打底）
  const subs = SUBCATEGORIES.filter((s) => !s.ask && (s.category === category || (category === '上衣' && s.base)));

  // 品項：去背圖與原始裁切各比一次，機率平均；同名的描述（例如三種毛衣說法）合併
  const a = await rank(vec, subs);
  const b = detVec ? await rank(detVec, subs) : null;
  const byZh = new Map();
  for (const r of a) byZh.set(r.zh, { ...r, p: (byZh.get(r.zh)?.p || 0) + r.p * (b ? 0.5 : 1) });
  if (b) for (const r of b) { const x = byZh.get(r.zh); if (x) x.p += r.p * 0.5; }
  const subRank = [...byZh.values()].filter((r) => !tiedSleeves || !SLEEVELESS_SUBS.has(r.zh)).sort((x, y) => y.p - x.p);
  let sub = subRank[0];
  let neck = null;
  if (HIGH_NECK[sub.zh]) {
    neck = await highNeckProb(cutoutPng).catch(() => null);
    const hi = neck != null && neck >= NECK_MIN && SUBCATEGORIES.find((s) => s.zh === HIGH_NECK[sub.zh]);
    if (hi) sub = { ...hi, p: sub.p };
  }
  category = sub.category;
  // 長度照原本的品項判斷（羅莉塔裙、短裙＝短）
  const lengthSub = sub.zh;
  if (category === '下身' && /裙/.test(sub.zh) && !/褲/.test(sub.zh) && await isTiered(vec)) {
    const cake = SUBCATEGORIES.find((s) => s.zh === '蛋糕裙');
    sub = { ...cake, p: sub.p, style: sub.style || cake.style };
    subRank.unshift(sub);
  }

  const [patterns, materials, styles, sleeves, colorRank, measured] = await Promise.all([
    rank(vec, PATTERN_OPTIONS),
    rank(vec, MATERIAL_OPTIONS),
    rank(vec, STYLE_OPTIONS),
    HAS_SLEEVES.has(category) ? rank(vec, SLEEVE_OPTIONS) : null,
    rank(vec, COLOR_OPTIONS),
    measureColors(cutoutPng),
  ]);

  // 顏色：SigLIP 很確定時用它的色名（光線偏色時比較準），色碼一律用量到的
  const siglipTop = colorRank[0];
  let colors = mergeDarks(measured.map((c) => ({ ...c })));
  // 併起來的深色只量得出「偏深的灰」：SigLIP 前幾名加起來偏咖啡色（深咖啡格紋常被量成炭灰）就叫咖啡色系
  if (colors[0]?.merged) {
    const top = colorRank.slice(0, 4);
    const sumOf = (names) => top.filter((c) => names.includes(c.zh)).reduce((n, c) => n + c.p, 0);
    const brown = top.find((c) => ['深咖啡', '咖啡'].includes(c.zh));
    if (brown && PALETTE[brown.zh] && sumOf(['深咖啡', '咖啡']) > Math.max(0.2, sumOf(DARK_NEUTRAL))) {
      colors[0] = { ...colors[0], name: brown.zh, hex: PALETTE[brown.zh], measuredName: colors[0].name, measuredHex: colors[0].hex };
    }
  }
  // 例外：SigLIP 說米白、但校正光線後量到的是沒什麼顏色的淺色（白、淺灰），通常是黃光下的白衣服
  const m0 = colors[0];
  const lab0 = m0 && rgbToLab(hexToRgbArr(m0.hex));
  const neutralLight = lab0 && lab0[0] > 55 && Math.hypot(lab0[1], lab0[2]) < 9 && ['白', '淺灰', '銀'].includes(m0.name);
  // 例外：量到的是很淺的顏色、SigLIP 的色名卻深很多（暖色燈光下的米白毛衣被叫成奶茶）：相信量到的。
  // 商品圖和試穿的提示照色名畫，叫錯會整件畫深
  const siglipLab = PALETTE[siglipTop.zh] && rgbToLab(hexToRgbArr(PALETTE[siglipTop.zh]));
  const muchDarker = lab0 && siglipLab && lab0[0] >= 80 && siglipLab[0] <= lab0[0] - 10;
  if (muchDarker) {
    // 維持量到的色名
  } else if (neutralLight && siglipTop.zh === '米白') {
    colors[0] = { ...m0, name: '白', hex: PALETTE['白'], measuredName: m0.name, measuredHex: m0.hex };
  } else if (colors.length && siglipTop.p > 0.45 && siglipTop.zh !== colors[0].name) {
    colors[0] = { ...colors[0], name: siglipTop.zh, hex: PALETTE[siglipTop.zh], measuredName: colors[0].name, measuredHex: colors[0].hex };
  } else if (!colors.length) {
    colors = [{ name: siglipTop.zh, hex: PALETTE[siglipTop.zh], share: 1 }];
  }
  // 同名的色塊合併
  const merged = [];
  for (const c of colors) {
    const m = merged.find((x) => x.name === c.name);
    if (m) m.share = Math.round((m.share + c.share) * 100) / 100; else merged.push(c);
  }
  colors = merged.slice(0, 3).map(({ merged: _m, ...c }) => c);

  const pattern = pickPattern(patterns, colors, category);
  const okMat = matFilter(category, sub.zh);
  let material = (materials.find((m) => okMat(m.zh)) || materials[0]).zh;
  // 花紋不是蕾絲時，材質也不說蕾絲（麻花針織加綁帶常被兩邊都說成蕾絲）：換下一個合理的材質
  if (material === '蕾絲' && pattern !== '蕾絲') material = (materials.find((m) => okMat(m.zh) && m.zh !== '蕾絲') || { zh: material }).zh;
  // 陰影裡的白色、淺灰常被量成「銀」；不是金屬、緞面這類會反光的材質就改叫淺灰
  if (colors[0]?.name === '銀' && !['金屬', '緞面'].includes(material)) {
    const dup = colors.findIndex((c, k) => k > 0 && c.name === '淺灰');
    colors[0] = { ...colors[0], name: '淺灰', measuredName: colors[0].measuredName || '銀' };
    if (dup > 0) { colors[0].share = Math.round((colors[0].share + colors[dup].share) * 100) / 100; colors.splice(dup, 1); }
  }
  const styleSet = new Set();
  if (sub.style) styleSet.add(sub.style);
  // 內衣只用少數幾種風格描述；其他類別第一名一定收，後面的要夠明顯才收
  const allowed = category === '內衣' ? ['性感', '甜美', '運動', '極簡', '優雅'] : null;
  const pool = styles.filter((s) => !allowed || allowed.includes(s.zh));
  pool.slice(0, 3).forEach((s, i) => { if (i === 0 || s.p > 0.2) styleSet.add(s.zh); });
  const styleList = [...styleSet].slice(0, 3);
  const sleeve = sleeves && sleeves[0].p > 0.5 ? sleeves[0].zh : null;

  // 保暖度依材質微調
  let warmth = sub.warmth;
  if (['毛呢', '刷毛', '針織', '絲絨', '粗花呢'].includes(material)) warmth += 1;
  if (['雪紡', '亞麻', '網紗'].includes(material)) warmth -= 1;
  if (sleeve === '無袖') warmth -= 1;
  warmth = clamp(warmth, 1, 5);

  const shape = await fitAndLength({ category, subcategory: sub.zh, vec, lengthSub });
  const patternWord = pattern !== '素色' && !sub.zh.includes(pattern) ? pattern : '';
  const name = `${colorWord(colors[0]?.name || '')}${patternWord}${sub.zh}`;

  return {
    name,
    category,
    subcategory: sub.zh,
    subcategoryOptions: subRank.slice(0, 5).map((s) => s.zh),
    colors,
    pattern,
    material,
    styles: styleList,
    sleeve,
    ...shape,
    warmth,
    formality: sub.formality,
    seasons: sub.seasons,
    occasions: occasionsFor(sub.formality, styleList, category),
    visible: category === '內衣' ? !!sub.visible : true,
    baseLayer: !!sub.base,
    confidence: { subcategory: +sub.p.toFixed(2), pattern: +patterns[0].p.toFixed(2), color: +siglipTop.p.toFixed(2), ...(neck != null ? { highNeck: +neck.toFixed(2) } : {}) },
    vec,
  };
}
