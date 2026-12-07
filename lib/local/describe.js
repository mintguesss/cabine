// 屬性辨識：對去背後的衣物算一次 FashionSigLIP 向量，再拿來比對品項、花紋、材質、風格、袖長、顏色。
// 顏色同時用兩種方法：像素 k-means 量色（準確的色碼）＋ SigLIP 判斷色名（比較不怕室內黃光偏色）。
import sharp from 'sharp';
import { embedImageBuffer, rank } from './siglip.js';
import { measureColors, PALETTE, rgbToLab } from '../colors.js';

import { SUBCATEGORIES, PATTERNS, MATERIALS, STYLES, SLEEVES, occasionsFor } from './taxonomy.js';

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
    const need = { 渲染: 0.6, 刺繡: 0.5, 拼接: 0.5 }[p.zh] || 0.3;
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

export async function describeItem({ cutoutPng, category, detVec = null }) {
  const vec = await embedImageBuffer(await previewFor(cutoutPng));
  // 發熱衣這類打底衣，偵測時常被當成上衣：上衣也一起比，贏了就改歸內衣（打底）
  const subs = SUBCATEGORIES.filter((s) => s.category === category || (category === '上衣' && s.base));

  // 品項：去背圖與原始裁切各比一次，機率平均；同名的描述（例如三種毛衣說法）合併
  const a = await rank(vec, subs);
  const b = detVec ? await rank(detVec, subs) : null;
  const byZh = new Map();
  for (const r of a) byZh.set(r.zh, { ...r, p: (byZh.get(r.zh)?.p || 0) + r.p * (b ? 0.5 : 1) });
  if (b) for (const r of b) { const x = byZh.get(r.zh); if (x) x.p += r.p * 0.5; }
  const subRank = [...byZh.values()].sort((x, y) => y.p - x.p);
  let sub = subRank[0];
  let neck = null;
  if (HIGH_NECK[sub.zh]) {
    neck = await highNeckProb(cutoutPng).catch(() => null);
    const hi = neck != null && neck >= NECK_MIN && SUBCATEGORIES.find((s) => s.zh === HIGH_NECK[sub.zh]);
    if (hi) sub = { ...hi, p: sub.p };
  }
  category = sub.category;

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
  let colors = measured.map((c) => ({ ...c }));
  // 例外：SigLIP 說米白、但校正光線後量到的是沒什麼顏色的淺色（白、淺灰），通常是黃光下的白衣服
  const m0 = colors[0];
  const lab0 = m0 && rgbToLab(hexToRgbArr(m0.hex));
  const neutralLight = lab0 && lab0[0] > 55 && Math.hypot(lab0[1], lab0[2]) < 9 && ['白', '淺灰', '銀'].includes(m0.name);
  if (neutralLight && siglipTop.zh === '米白') {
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
  colors = merged.slice(0, 3);

  const pattern = pickPattern(patterns, colors, category);
  const okMat = matFilter(category, sub.zh);
  const material = (materials.find((m) => okMat(m.zh)) || materials[0]).zh;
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
