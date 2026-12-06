// 本機偵測：Florence-2 找候選框 → FashionSigLIP 逐框確認是不是衣物、是哪一類 → 合併重複的框。
import sharp from 'sharp';
import { Tensor } from '@huggingface/transformers';
import { getFlorence, getParser, getSam2, toRawImage, SAM2_ENABLED } from './models.js';
import { embedImageBuffer, rank } from './siglip.js';
import { SUBCATEGORIES, NEGATIVES } from './taxonomy.js';

// Florence-2 物件偵測的標籤 → 類別（null = 不是衣物，直接忽略）
const OD_MAP = {
  footwear: '鞋子', shoe: '鞋子', shoes: '鞋子', boot: '鞋子', boots: '鞋子', sandal: '鞋子', sandals: '鞋子',
  'high heels': '鞋子', sneakers: '鞋子', slipper: '鞋子',
  trousers: '下身', jeans: '下身', shorts: '下身', pants: '下身', skirt: '下身', miniskirt: '下身',
  dress: '洋裝連身', 'swimwear': '洋裝連身',
  coat: '外套', jacket: '外套', suit: '外套',
  shirt: '上衣', 't-shirt': '上衣', top: '上衣', blouse: '上衣', sweater: '上衣', jersey: '上衣', 'tank top': '上衣',
  handbag: '包包', bag: '包包', backpack: '包包', luggage: '包包', 'luggage and bags': '包包', briefcase: '包包', purse: '包包',
  hat: '配件', cap: '配件', 'sun hat': '配件', fedora: '配件', 'cowboy hat': '配件', sunglasses: '配件', glasses: '配件',
  goggles: '配件', belt: '配件', watch: '配件', scarf: '配件', tie: '配件', necklace: '配件', earrings: '配件', sock: '配件',
  clothing: '?', 'fashion accessory': '?',
};
// 衣服常被搭在這些家具上（椅背、沙發、床）
const FURNITURE_LABELS = new Set(['chair', 'couch', 'sofa', 'bed', 'bench', 'stool', 'studio couch', 'office chair', 'loveseat', 'table']);
const PERSON_LABELS = new Set(['person', 'man', 'woman', 'boy', 'girl', 'human face', 'human body', 'human leg', 'human arm', 'human hand', 'human head']);
const GROUNDING_TEXT = 'shirt. sweater. jacket. coat. pants. jeans. skirt. dress. shoes. bag. backpack. hat. belt. sunglasses.';

const area = (b) => Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
function inter(a, b) {
  return area({ x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) });
}
const iou = (a, b) => { const i = inter(a, b); return i / (area(a) + area(b) - i || 1); };
const containment = (small, big) => inter(small, big) / (area(small) || 1);
const union = (a, b) => ({ x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) });

// 同一張照片跑好幾個任務：視覺編碼器只算一次（最花時間的部分），每個任務只重算文字和解碼
async function runFlorence(image, tasks) {
  const { model, processor } = await getFlorence();
  const { pixel_values } = await processor.image_processor(image);
  const image_features = await model.encode_image({ pixel_values });
  const results = [];
  for (const [task, text = ''] of tasks) {
    const { input_ids, attention_mask } = processor.tokenizer(processor.construct_prompts(processor.construct_prompts(task + text)));
    const merged = model._merge_input_ids_with_image_features({ inputs_embeds: await model.encode_text({ input_ids }), image_features, input_ids, attention_mask });
    const ids = await model.generate({ ...merged, max_new_tokens: 256, num_beams: 3, do_sample: false });
    const decoded = processor.batch_decode(ids, { skip_special_tokens: false })[0];
    const r = processor.post_process_generation(decoded, task, image.size)[task];
    results.push((r.bboxes || []).map((b, i) => ({
      label: String(r.labels[i] || '').trim().toLowerCase(),
      box: { x1: b[0] / image.width, y1: b[1] / image.height, x2: b[2] / image.width, y2: b[3] / image.height },
    })));
  }
  return results;
}

/**
 * 裁切候選框（外擴一點保留邊緣），給 SigLIP 判斷。
 * 有遮罩時把不屬於這件衣物的像素塗成灰色：不然框裡最顯眼的東西（領帶、背包）會搶走判斷。
 */
export async function cropFor(norm, box, { pad = 0.04, mask = null } = {}) {
  const w = box.x2 - box.x1, h = box.y2 - box.y1, p = Math.max(w, h) * pad;
  const x1 = Math.max(0, box.x1 - p), y1 = Math.max(0, box.y1 - p);
  const x2 = Math.min(1, box.x2 + p), y2 = Math.min(1, box.y2 + p);
  const left = Math.floor(x1 * norm.width), top = Math.floor(y1 * norm.height);
  const width = Math.max(4, Math.min(norm.width - left, Math.ceil((x2 - x1) * norm.width)));
  const height = Math.max(4, Math.min(norm.height - top, Math.ceil((y2 - y1) * norm.height)));
  let img = sharp(norm.buf).extract({ left, top, width, height });
  if (mask) {
    const alpha = await sharp(Buffer.from(mask.data.buffer, mask.data.byteOffset, mask.data.length), { raw: { width: mask.width, height: mask.height, channels: 1 } })
      .resize(norm.width, norm.height).extract({ left, top, width, height }).blur(1.5).extractChannel(0).raw().toBuffer();
    const rgb = await img.removeAlpha().raw().toBuffer();
    const rgba = Buffer.alloc(width * height * 4);
    let lum = 0, n = 0;
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = alpha[i];
      if (alpha[i] > 128) { lum += 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]; n++; }
    }
    // 白底最像商品照（SigLIP 就是用商品照訓練的）；衣服本身很淺時改用灰底，避免融進背景
    const bg = n && lum / n > 190 ? '#8c8c8c' : '#ffffff';
    img = sharp(rgba, { raw: { width, height, channels: 4 } }).flatten({ background: bg });
  }
  return img.resize(448, 448, { fit: 'inside' }).jpeg({ quality: 90 }).toBuffer();
}

const CLASS_OPTIONS = [...SUBCATEGORIES, ...NEGATIVES];

async function classifyCrop(buf) {
  const vec = await embedImageBuffer(buf);
  const ranked = await rank(vec, CLASS_OPTIONS);
  const byCat = {};
  let neg = 0;
  for (const r of ranked) {
    if (r.negative) neg += r.p;
    else byCat[r.category] = (byCat[r.category] || 0) + r.p;
  }
  return { vec, ranked, byCat, neg };
}

/**
 * SigLIP 判斷一個框：回傳各類別機率、最可能的品項、是不是衣物。
 * 有遮罩時「有遮」和「沒遮」各判斷一次取較好的：遮罩不完整時沒遮的比較準，框裡有搶眼雜物時有遮的比較準。
 */
export async function classifyBox(norm, box, mask = null) {
  const plain = await classifyCrop(await cropFor(norm, box));
  if (!mask) return plain;
  const masked = await classifyCrop(await cropFor(norm, box, { mask }));
  const byCat = {};
  for (const k of new Set([...Object.keys(plain.byCat), ...Object.keys(masked.byCat)])) {
    byCat[k] = Math.max(plain.byCat[k] || 0, masked.byCat[k] || 0);
  }
  const best = masked.neg <= plain.neg ? masked : plain;
  return { vec: masked.vec, ranked: best.ranked, byCat, neg: Math.min(plain.neg, masked.neg), alt: best === masked ? plain : masked };
}

// SegFormer 衣物解析的類別 → 類別提示
const PARSE_MAP = {
  'Upper-clothes': '上衣', Skirt: '下身', Pants: '下身', Dress: '洋裝連身',
  'Left-shoe': '鞋子', 'Right-shoe': '鞋子', Bag: '包包', Hat: '配件', Sunglasses: '配件', Belt: '配件', Scarf: '配件',
};
// 衣物解析偶爾會標錯，但不會錯到離譜：上身的區塊不會是鞋子
const PARSE_COMPAT = {
  上衣: ['上衣', '外套', '洋裝連身', '內衣'], 下身: ['下身', '洋裝連身'], 洋裝連身: ['洋裝連身', '上衣', '下身'],
  鞋子: ['鞋子'], 包包: ['包包'], 配件: ['配件', '內衣'],
};
const BODY_LABELS = new Set(['Face', 'Left-leg', 'Right-leg', 'Left-arm', 'Right-arm', 'Hair']);

/** 把解析遮罩切成連通區塊，回傳每塊的外框。 */
function maskComponents(mask, minFrac) {
  const W = mask.width, H = mask.height, d = mask.data;
  // 縮小後再找連通區塊（速度）
  const s = Math.min(1, 200 / Math.max(W, H));
  const sw = Math.max(1, Math.round(W * s)), sh = Math.max(1, Math.round(H * s));
  const bin = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    bin[y * sw + x] = d[Math.min(H - 1, Math.floor(y / s)) * W + Math.min(W - 1, Math.floor(x / s))] > 127 ? 1 : 0;
  }
  const seen = new Uint8Array(sw * sh), out = [];
  for (let i = 0; i < bin.length; i++) {
    if (!bin[i] || seen[i]) continue;
    let n = 0, x1 = sw, y1 = sh, x2 = 0, y2 = 0;
    const st = [i]; seen[i] = 1;
    while (st.length) {
      const p = st.pop(), x = p % sw, y = (p - x) / sw;
      n++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < sw - 1 ? p + 1 : -1, y > 0 ? p - sw : -1, y < sh - 1 ? p + sw : -1]) {
        if (q >= 0 && bin[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    if (n / (sw * sh) >= minFrac) out.push({ frac: n / (sw * sh), box: { x1: x1 / sw, y1: y1 / sh, x2: (x2 + 1) / sw, y2: (y2 + 1) / sh } });
  }
  return out;
}

/** 遮罩佔畫面比例與外框（縮小後計算） */
function maskStats(mask) {
  const W = mask.width, H = mask.height, d = mask.data;
  const step = Math.max(1, Math.floor(Math.max(W, H) / 200));
  let n = 0, tot = 0, x1 = 1, y1 = 1, x2 = 0, y2 = 0;
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    tot++;
    if (d[y * W + x] > 127) { n++; x1 = Math.min(x1, x / W); x2 = Math.max(x2, x / W); y1 = Math.min(y1, y / H); y2 = Math.max(y2, y / H); }
  }
  return { frac: n / tot, box: { x1, y1, x2, y2 } };
}

/**
 * 從背後或低角度拍裙子時，衣物解析常把裙子標成上衣。
 * 判斷依據：上衣區塊頂到畫面上緣、正下方直接接著腿、沒有手臂和臉，也沒有褲裙區塊 → 其實是下身。
 */
function upperIsSkirt(parse) {
  const st = {};
  for (const p of parse) st[p.label] = maskStats(p.mask);
  const up = st['Upper-clothes'];
  if (!up || up.frac < 0.05) return false;
  const f = (l) => st[l]?.frac || 0;
  if (f('Pants') + f('Skirt') + f('Dress') > 0.01) return false;
  if (f('Left-arm') + f('Right-arm') > 0.003 || f('Face') > 0.002) return false;
  const legs = ['Left-leg', 'Right-leg'].map((l) => st[l]).filter((l) => l && l.frac > 0.01);
  if (!legs.length) return false;
  const legTop = Math.min(...legs.map((l) => l.box.y1));
  return up.box.y1 < 0.03 && Math.abs(legTop - up.box.y2) < 0.2 && legTop > up.box.y1 + 0.2;
}

/**
 * 用 SAM2 把框裡的主體切出來。回傳兩個遮罩：
 * classify＝分數夠高的候選裡面積最大的（整件衣服都在裡面，判斷類別比較準）；
 * fence＝分數最高的（邊界最乾淨，去背用）。
 */
async function samMaskForBox(norm, box, enc) {
  const { model, processor } = await getSam2();
  enc.v ||= await (async () => {
    const image = await toRawImage(norm.buf);
    return { image, emb: await model.get_image_embeddings(await processor(image)) };
  })();
  const { image, emb } = enc.v;
  const W = norm.width, H = norm.height;
  const inputs = await processor(image, { input_boxes: [[[box.x1 * W, box.y1 * H, box.x2 * W, box.y2 * H]]] });
  const o = await model({ ...inputs, ...emb });
  const masks = await processor.post_process_masks(o.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
  const m = masks[0][0];
  const [K, mh, mw] = m.dims;
  const sc = [...o.iou_scores.data];
  const cands = [];
  for (let k = 0; k < K; k++) {
    if (sc[k] < 0.8) continue;
    const data = new Uint8Array(mw * mh);
    let n = 0;
    for (let i = 0; i < mw * mh; i++) if (m.data[k * mw * mh + i]) { data[i] = 255; n++; }
    if (n / (mw * mh) > 0.03) cands.push({ n, score: sc[k], mask: { data, width: mw, height: mh } });
  }
  if (!cands.length) return null;
  return {
    classify: cands.reduce((a, b) => (b.n > a.n ? b : a)).mask,
    fence: cands.reduce((a, b) => (b.score > a.score ? b : a)).mask,
  };
}

/**
 * 一堆衣服逐件切開：SAM2 在整張照片撒 G×G 個點，每點切出 3 種大小的塊，
 * 去掉重複的、SigLIP 判斷是衣服的留下，再去掉「整堆」和「同一件的局部（袖子、口袋）」。
 * 只回傳上衣／下身／洋裝／外套：鞋子、包包、配件 Florence 本來就找得到，這裡容易把地毯、行李箱、氣泡紙看成包包配件。
 */
const PILE_GRID = 10, PILE_S = 64;
async function pileItems(norm, enc) {
  const { model, processor } = await getSam2();
  enc.v ||= await (async () => {
    const image = await toRawImage(norm.buf);
    return { image, emb: await model.get_image_embeddings(await processor(image)) };
  })();
  const { emb } = enc.v;
  const labels = new Tensor('int64', new BigInt64Array([1n]), [1, 1, 1]);
  const cands = [];
  for (let gy = 0; gy < PILE_GRID; gy++) for (let gx = 0; gx < PILE_GRID; gx++) {
    // SAM2 把整張照片拉成 1024×1024（不補邊）；直接給座標比每次跑 processor 快 8 倍
    const pts = new Tensor('float32', new Float32Array([(gx + 0.5) / PILE_GRID * 1024, (gy + 0.5) / PILE_GRID * 1024]), [1, 1, 1, 2]);
    const o = await model({ ...emb, input_points: pts, input_labels: labels });
    const scores = o.iou_scores.data, d = o.pred_masks.data, M = 256 * 256;
    for (let k = 0; k < scores.length; k++) {
      if (scores[k] < 0.88) continue;
      // 低解析遮罩 256×256 直接對應整張照片；存成 0～255 的機率，放大給去背用時邊緣比較平順
      const data = new Uint8Array(M), s = new Uint8Array(PILE_S * PILE_S);
      let n = 0, x1 = 256, y1 = 256, x2 = 0, y2 = 0;
      for (let i = 0; i < M; i++) {
        const v = d[k * M + i];
        data[i] = 255 / (1 + Math.exp(-v));
        if (v > 0) {
          n++;
          const x = i % 256, y = (i - x) / 256;
          if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
          s[(y >> 2) * PILE_S + (x >> 2)] = 1;
        }
      }
      const frac = n / M;
      if (frac < 0.01 || frac > 0.6) continue;
      const box = { x1: x1 / 256, y1: y1 / 256, x2: (x2 + 1) / 256, y2: (y2 + 1) / 256 };
      // 碰到三個邊以上的多半是地板、牆、床單
      if ([box.x1 < 0.02, box.y1 < 0.02, box.x2 > 0.98, box.y2 > 0.98].filter(Boolean).length >= 3) continue;
      cands.push({ mask: { data, width: 256, height: 256 }, s, n: s.reduce((a, b) => a + b, 0), frac, box, score: scores[k] });
    }
  }
  const ov = (a, b) => { let i = 0; for (let k = 0; k < a.s.length; k++) i += a.s[k] & b.s[k]; return i; };
  cands.sort((a, b) => b.score - a.score);
  const uniq = [];
  for (const c of cands) if (!uniq.some((u) => { const i = ov(u, c); return i / (u.n + c.n - i || 1) > 0.7; })) uniq.push(c);

  const cloth = [];
  for (const u of uniq.slice(0, 24)) {
    // 只看 SAM2 切出來的那塊（遮掉旁邊）：沒遮的話，框到一角地板也會因為旁邊有衣服被當成衣服
    const r = await classifyCrop(await cropFor(norm, u.box, { mask: u.mask }));
    const g = ['上衣', '下身', '洋裝連身', '外套'].map((k) => [k, r.byCat[k] || 0]).sort((a, b) => b[1] - a[1]);
    const [category, p] = g[0];
    // 上衣和外套常常分數對半（西裝外套、襯衫），合起來算才不會漏
    const garmentP = g.reduce((a, [, v]) => a + v, 0);
    if (process.env.PILE_DEBUG) console.log('pile', category, p.toFixed(2), 'garment', garmentP.toFixed(2), 'cloth', (1 - r.neg).toFixed(2), JSON.stringify(u.box));
    // 碰到畫面邊緣的塊常是地板、桌面的一角：要求更確定
    const edge = u.box.x1 < 0.01 || u.box.y1 < 0.01 || u.box.x2 > 0.99 || u.box.y2 > 0.99;
    if (1 - r.neg < 0.85 || garmentP < (edge ? 0.9 : 0.7)) continue;
    // 圍巾、包包這類比較像配件的不算（這裡只補衣服）
    if (Math.max(r.byCat['配件'] || 0, r.byCat['包包'] || 0, r.byCat['鞋子'] || 0) > p) continue;
    const sub = r.ranked.filter((x) => !x.negative && x.category === category).sort((x, y) => y.p - x.p)[0];
    cloth.push({ ...u, category, confidence: Math.min(1, garmentP), sub, vec: r.vec, r });
  }
  const inside = (a, b) => ov(a, b) / (a.n || 1); // a 有多少在 b 裡面
  const isPile = (c) => cloth.filter((d) => d !== c && inside(d, c) > 0.8).length >= 2;
  const kept = cloth.filter((c) => !isPile(c) &&
    !cloth.some((d) => d !== c && d.category === c.category && d.n > c.n && inside(c, d) > 0.8 && !isPile(d)));
  // 衣架上一整排、或一疊同類的：多數是上衣時，少數被看成洋裝、褲子的（掛著的長襯衫）多半也是上衣
  const count = {};
  for (const c of kept) count[c.category] = (count[c.category] || 0) + 1;
  const [maj, nMaj] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] || [];
  if (nMaj >= 3 && nMaj / kept.length > 0.5) {
    for (const c of kept) {
      if (c.category === maj || (c.r.byCat[maj] || 0) < 0.15) continue;
      c.category = maj;
      c.sub = c.r.ranked.filter((x) => !x.negative && x.category === maj).sort((x, y) => y.p - x.p)[0];
    }
  }
  return kept.map((c) => ({ box: c.box, category: c.category, confidence: c.confidence, sub: c.sub, sources: ['pile-sam'], vec: c.vec, fence: c.mask }));
}

/**
 * @param norm normalizeImage 的結果
 * @returns {Promise<{ items: Array<{box, category, confidence, sub, sources}>, hasPerson: boolean, parse, debug }>}
 */
export async function detectLocal(norm) {
  const image = await toRawImage(norm.buf);
  const [od, grounded] = await runFlorence(image, [['<OD>'], ['<CAPTION_TO_PHRASE_GROUNDING>', GROUNDING_TEXT]]);
  const parse = await (await getParser())(image);

  const bodyFrac = parse.filter((p) => BODY_LABELS.has(p.label))
    .reduce((s, p) => s + p.mask.data.reduce((n, v) => n + (v > 127), 0) / (p.mask.width * p.mask.height), 0);
  const hasPerson = od.some((d) => PERSON_LABELS.has(d.label)) || bodyFrac > 0.01;
  const personBoxes = od.filter((d) => PERSON_LABELS.has(d.label) && area(d.box) > 0.05).map((d) => d.box);
  const furniture = od.filter((d) => FURNITURE_LABELS.has(d.label)).map((d) => d.box);
  const skirtFix = hasPerson && upperIsSkirt(parse);

  // 1. 收集候選框：Florence 物件偵測（標籤可靠）、片語定位（補漏）、衣物解析（穿在身上的衣服）
  let cands = [];
  for (const d of od) {
    const hint = OD_MAP[d.label];
    if (!hint) continue;
    // 配件（襪子、手錶…）的框不會佔掉大半張照片；這種標籤多半是認錯，只當一般候選框
    const tooBig = hint === '配件' && area(d.box) > 0.25;
    cands.push({ box: d.box, hint: hint === '?' || tooBig ? null : hint, sources: ['od:' + d.label], strong: hint !== '?' && !tooBig });
  }
  for (const d of grounded) cands.push({ box: d.box, hint: null, sources: ['ground:' + d.label], strong: false });
  // 衣物解析只在有人穿著時可靠；平拍照片上它常把整堆東西當成上衣
  if (hasPerson) {
    for (const p of parse) {
      let hint = PARSE_MAP[p.label];
      if (!hint) continue;
      const fixed = skirtFix && p.label === 'Upper-clothes';
      if (fixed) hint = '下身';
      const comps = maskComponents(p.mask, hint === '鞋子' || hint === '配件' ? 0.002 : 0.012);
      if (!comps.length) continue;
      // 衣服常被手臂、包包切成好幾塊：同一類的碎塊合成一件（鞋子、包包例外，可能真的有兩個）
      const separate = hint === '鞋子' || hint === '包包';
      const groups = separate ? comps.map((c) => [c]) : [comps.filter((c) => c.frac >= Math.max(...comps.map((x) => x.frac)) * 0.2)];
      for (const g of groups) {
        const box = g.map((c) => c.box).reduce(union);
        cands.push({ box, hint, sources: ['parse:' + p.label + (fixed ? '→Skirt' : '')], strong: false, parsed: true, mask: p.mask, fixed });
      }
    }
  }

  // 太小、幾乎整張照片、或其實是整個人的框都不要
  cands = cands.filter((c) => {
    const a = area(c.box);
    if (a < 0.003) return false;
    if (a > 0.9 && !c.strong && !c.parsed) return false;
    if (!c.strong && !c.parsed && personBoxes.some((p) => iou(p, c.box) > 0.85)) return false;
    return true;
  });

  // 2. 幾乎一樣的框先合併（同一個東西被兩種方式各找到一次）
  const merged = [];
  for (const c of cands) {
    // 衣物解析的框帶著遮罩，不和別的來源合併（不然背包的框會被套上上衣的遮罩）
    const m = !c.parsed && merged.find((x) => !x.parsed && iou(x.box, c.box) > 0.85);
    if (m) {
      m.sources.push(...c.sources);
      m.strong ||= c.strong;
      m.parsed ||= c.parsed;
      m.hint ||= c.hint;
    } else merged.push({ ...c, sources: [...c.sources] });
  }

  // 3. SigLIP 逐框判斷（衣物解析的框用遮罩遮掉旁邊的東西再判斷）
  const judged = [];
  for (const c of merged) {
    const r = await classifyBox(norm, c.box, c.mask || null);
    const scores = { ...r.byCat };
    // Florence 物件偵測的標籤很可靠，給它的類別加權；衣物解析的類別只當參考
    if (c.hint) scores[c.hint] = (scores[c.hint] || 0) + (c.strong ? 0.35 : 0.12);
    // 衣物解析的 Upper-clothes 同時包含上衣和外套
    if (c.parsed && c.hint === '上衣') scores['外套'] = (scores['外套'] || 0) + 0.08;
    let ordered = Object.entries(scores).sort((x, y) => y[1] - x[1]);
    // 衣物解析的框：SigLIP 結果和解析類別不相容時，除非 SigLIP 非常確定，否則只在相容類別裡選
    // 上衣／褲裙／洋裝的解析區塊很大，不可能是皮帶、領帶這類小配件或包包（SigLIP 常被身上的小東西帶走）
    const garment = ['上衣', '下身', '洋裝連身'].includes(c.hint);
    if (c.parsed && c.hint && !PARSE_COMPAT[c.hint].includes(ordered[0]?.[0]) && (garment || (r.byCat[ordered[0]?.[0]] || 0) < 0.85)) {
      ordered = ordered.filter(([k]) => PARSE_COMPAT[c.hint].includes(k));
      // 被身上的領帶、皮帶、項鍊、圍巾搶走分數的上衣／褲子，等一下放寬門檻
      const top = [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative).sort((x, y) => y.p - x.p)[0];
      c.overruled = top?.category === '配件' && /領帶|皮帶|項鍊|圍巾/.test(top.zh) ? top.zh : false;
    }
    // Florence 明確說是衣褲、SigLIP 也覺得有一定可能：照 Florence（SigLIP 容易被框裡一起入鏡的鞋子帶走）
    if (c.strong && ['上衣', '下身', '外套', '洋裝連身'].includes(c.hint) && ordered[0]?.[0] !== c.hint && (r.byCat[c.hint] || 0) >= 0.2) {
      ordered = [[c.hint, scores[c.hint]], ...ordered.filter(([k]) => k !== c.hint)];
    }
    const [category, catScore] = ordered[0] || [];
    const clothingP = 1 - r.neg;
    const a = area(c.box);
    let keep;
    if (c.strong) keep = clothingP > 0.15;
    else if (c.parsed && c.hint === '配件') {
      const want = { 'parse:Hat': /帽/, 'parse:Sunglasses': /眼鏡/, 'parse:Belt': /皮帶/, 'parse:Scarf': /圍巾/ }[c.sources[0]];
      const sub = [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === '配件').sort((x, y) => y.p - x.p)[0];
      keep = category === '配件' && catScore > 0.6 && clothingP > 0.6 && want?.test(sub?.zh || '');
    } else if (c.parsed) keep = clothingP > 0.35 && (catScore > 0.4 || ((c.overruled || c.fixed) && garment && catScore > 0.08));
    else keep = clothingP > 0.6 && r.byCat[category] > 0.6 && a > 0.015; // 只有片語定位找到的：要求更嚴
    judged.push({
      ...c, category, confidence: Math.min(1, catScore), clothingP, keep,
      sub: [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === category).sort((x, y) => y.p - x.p)[0],
      vec: r.vec, r,
    });
  }
  let items = judged.filter((j) => j.keep);
  // Florence 說是褲子、SigLIP 卻說是鞋子：多半是框裡同時拍到鞋子。框裡已經有那雙鞋，就照 Florence 的標籤
  for (const i of items) {
    if (!i.strong || !i.hint || i.category === i.hint) continue;
    if (items.some((o) => o !== i && o.category === i.category && containment(o.box, i.box) > 0.6)) {
      const sub = [i.r.ranked, i.r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === i.hint).sort((x, y) => y.p - x.p)[0];
      Object.assign(i, { category: i.hint, confidence: Math.min(1, (i.r.byCat[i.hint] || 0) + 0.35), sub });
    }
  }
  // 只有片語定位找到、把整雙鞋包在裡面的大框：是同一雙鞋（或連腿一起框），丟掉
  //   例外：大框剛好包住左右兩隻（腳張開時兩隻離很遠），它就是那雙鞋的框
  const isPairBox = (i) => {
    const inside = items.filter((o) => o !== i && o.category === '鞋子' && containment(o.box, i.box) > 0.7 && area(o.box) < area(i.box) * 0.5);
    for (const a of inside) for (const b of inside) {
      if (a !== b && iou(a.box, b.box) < 0.1 && area(i.box) < area(union(a.box, b.box)) * 1.6) return true;
    }
    return false;
  };
  items = items.filter((i) => i.category !== '鞋子' || i.strong || i.parsed || isPairBox(i) ||
    !items.some((o) => o !== i && o.category === '鞋子' && (o.strong || o.parsed) && containment(o.box, i.box) > 0.6 && area(i.box) > area(o.box) * 2.5));
  // 身上的小配件（領帶、皮帶）被定位成整個上半身的框：和上衣解析區塊幾乎重疊的配件框丟掉
  const garments = items.filter((i) => i.parsed && ['上衣', '下身', '洋裝連身'].includes(i.hint) && i.category !== '配件');
  items = items.filter((i) => i.category !== '配件' || i.strong || !garments.some((g) => iou(g.box, i.box) > 0.6));
  const shoeEvidence = items.filter((i) => i.category === '鞋子' && (i.strong || (i.parsed && i.hint === '鞋子')));
  items = items.filter((i) => i.category !== '鞋子' || i.strong || (i.parsed && i.hint === '鞋子') ||
    shoeEvidence.some((e) => containment(e.box, i.box) > 0.5) ||
    (i.confidence > 0.9 && i.clothingP > 0.9 && area(i.box) < 0.25));

  // 沒有人時，椅腳、桌腳常被看成穿著襪子的腿：和家具框重疊、只有片語定位找到的襪類不要
  if (!hasPerson && furniture.length) {
    items = items.filter((i) => !(i.category === '配件' && /襪/.test(i.sub?.zh || '') && !i.strong &&
      furniture.some((f) => containment(i.box, f) > 0.6)));
  }

  // 4. 鞋子：左右腳分開的框合併成一雙；被一雙的框包住的小框直接併入
  // 襪子也是左右兩隻算一件
  const isPair = (i) => i.category === '鞋子' || (i.category === '配件' && /襪/.test(i.sub?.zh || '') && !/褲襪/.test(i.sub?.zh || ''));
  const shoes = items.filter(isPair)
    .sort((x, y) => (y.strong - x.strong) || (area(x.box) - area(y.box)));
  const others = items.filter((i) => !isPair(i));
  const pairs = [];
  for (const s of shoes) {
    const absorb = (p, grow) => {
      p.sources.push(...s.sources);
      p.confidence = Math.max(p.confidence, s.confidence);
      if (grow) { p.box = union(p.box, s.box); p.count = 2; }
    };
    const same = (p) => p.category === s.category;
    const inside = pairs.find((p) => same(p) && containment(s.box, p.box) > 0.7);
    if (inside) { absorb(inside, false); continue; }
    const coveredAll = pairs.filter((p) => same(p) && p.count < 2 && containment(p.box, s.box) > 0.7);
    if (coveredAll.length === 2) {
      // 一個大框剛好包住兩隻分開的鞋（腳張開時離很遠）：合成一雙
      const [a, b] = coveredAll;
      a.box = union(a.box, b.box); a.count = 2;
      a.sources.push(...b.sources, ...s.sources);
      a.confidence = Math.max(a.confidence, b.confidence, s.confidence);
      pairs.splice(pairs.indexOf(b), 1);
      continue;
    }
    const covers = coveredAll[0] || pairs.find((p) => same(p) && containment(p.box, s.box) > 0.7);
    if (covers) {
      // 大框剛好框住一雙（約兩隻鞋大小）就採用，否則只記來源
      absorb(covers, covers.count < 2 && area(s.box) < area(covers.single) * 3);
      continue;
    }
    const w = s.box.x2 - s.box.x1, h = s.box.y2 - s.box.y1;
    const grown = { x1: s.box.x1 - w * 1.1, y1: s.box.y1 - h * 0.7, x2: s.box.x2 + w * 1.1, y2: s.box.y2 + h * 0.7 };
    const near = pairs.find((p) => {
      if (p.count >= 2 || !same(p)) return false;
      const ratio = area(s.box) / (area(p.single) || 1);
      return inter(grown, p.single) > 0 && ratio > 0.3 && ratio < 3.3;
    });
    if (near) absorb(near, true);
    else pairs.push({ ...s, single: s.box, count: 1, sources: [...s.sources] });
  }
  items = [...others, ...pairs];
  // 包包不會整個在一雙鞋的框裡（毛靴的毛邊、鞋口常被看成小包）
  items = items.filter((i) => i.category !== '包包' || i.strong || !pairs.some((p) => p.category === '鞋子' && containment(i.box, p.box) > 0.8));

  // 5. 同類別重疊的框只留一個（信心高、來源多的優先），重複到穩定為止
  //    鞋子、配件可能真的有好幾個靠在一起，所以門檻較嚴
  const groundOnly = (x) => !x.strong && !x.parsed;
  const dedupe = (list) => {
    list.sort((x, y) => (y.strong - x.strong) || (y.sources.length - x.sources.length) || (y.confidence - x.confidence));
    const out = [];
    for (const it of list) {
      const loose = it.category !== '配件' && it.category !== '鞋子';
      const dup = out.find((f) => f.category === it.category && (
        iou(f.box, it.box) > (loose ? 0.3 : 0.45) ||
        containment(it.box, f.box) > (loose ? 0.6 : 0.8) ||
        containment(f.box, it.box) > (loose ? 0.6 : 0.8) ||
        (loose && groundOnly(it) && containment(it.box, f.box) > 0.25)));
      if (!dup) { out.push(it); continue; }
      dup.sources.push(...it.sources);
      // 衣服的範圍以分割遮罩最準：合併時優先採用衣物解析的框
      if (loose && it.parsed && !dup.parsed) { dup.box = it.box; dup.parsed = true; dup.mask = it.mask; dup.hint ||= it.hint; }
    }
    return out;
  };
  let final = items;
  for (let pass = 0; pass < 3; pass++) {
    const before = final.length;
    final = dedupe(final);
    if (final.length === before && pass > 0) break;
  }

  // 5b. 上衣和外套常常是同一件被兩邊各判一次（帽T、針織外套），帽子部分也會被另外框成一件
  //     沒有人時：一個框大半在另一個框裡就合併；有人時（可能是外套裡面穿T恤）只合併幾乎重疊的
  {
    const tops = final.filter((f) => f.category === '上衣' || f.category === '外套').sort((x, y) => area(y.box) - area(x.box));
    const gone = new Set();
    for (const big of tops) {
      if (gone.has(big)) continue;
      for (const small of tops) {
        if (small === big || gone.has(small)) continue;
        const same = hasPerson ? iou(small.box, big.box) > 0.65 : containment(small.box, big.box) > 0.8;
        if (!same) continue;
        gone.add(small);
        big.sources.push(...small.sources);
        if (small.confidence > big.confidence) Object.assign(big, { category: small.category, confidence: small.confidence, sub: small.sub, vec: small.vec });
      }
    }
    final = final.filter((f) => !gone.has(f));
  }

  // 6. 洋裝已經涵蓋上身和下身：洋裝框內的上衣、下身多半是同一件被拆開
  let result = final.filter((f) => {
    if (f.category !== '上衣' && f.category !== '下身') return true;
    return !final.some((d) => d.category === '洋裝連身' && containment(f.box, d.box) > 0.6 && d.confidence >= f.confidence * 0.8);
  });

  // 7. 一個框裡面包了兩件以上其他衣物 → 多半是「整個人」或「整堆衣服」，丟掉
  result = result.filter((f) => {
    if (f.category === '洋裝連身' || f.category === '外套') return true;
    const inside = result.filter((g) => g !== f && g.category !== f.category && containment(g.box, f.box) > 0.85);
    return inside.length < 2;
  });

  // 8. 照片裡有明顯主角時，遠處很小的人身上的衣物不算
  const mainArea = Math.max(0, ...result.filter((r) => r.category !== '配件').map((r) => area(r.box)));
  if (mainArea > 0.12) {
    result = result.filter((r) => r.strong || r.category === '配件' || area(r.box) > 0.012);
  }

  // 8b. 搭在椅背、沙發上的衣服：框裡大半是家具，SigLIP 會說是毯子或椅子。
  //     沒人、有家具、也還沒找到衣服時，用 SAM2 切出框裡的主體（去掉椅子、地板）再判斷一次
  const GARMENTS = ['上衣', '下身', '洋裝連身', '外套'];
  //     有人入鏡但看不到臉（只拍到膝蓋、腳）也算：衣服不是穿在身上的
  const faceSeen = od.some((d) => d.label === 'human face') ||
    parse.some((p) => p.label === 'Face' && maskStats(p.mask).frac > 0.002);
  const samEnc = {};
  if (SAM2_ENABLED && !faceSeen && furniture.length && !result.some((r) => GARMENTS.includes(r.category))) {
    const tried = judged.filter((j) => !j.keep && area(j.box) > 0.08 && furniture.some((f) => containment(j.box, f) > 0.5))
      .sort((x, y) => area(y.box) - area(x.box)).slice(0, 4);
    const rescued = [];
    for (const c of tried) {
      try {
        const sam = await samMaskForBox(norm, c.box, samEnc);
        if (!sam) continue;
        const r = await classifyBox(norm, maskStats(sam.classify).box, sam.classify);
        const { box } = maskStats(sam.fence);
        // 去背用的那塊也要像衣服（框裡有大片地毯、地板時，SAM2 常常切到地板）
        // 碰到畫面三個邊以上的多半是地板、牆
        const edges = [box.x1 < 0.02, box.y1 < 0.02, box.x2 > 0.98, box.y2 > 0.98].filter(Boolean).length;
        if (edges >= 3) continue;
        if (sam.fence !== sam.classify) {
          const rf = await classifyBox(norm, box, sam.fence);
          if (1 - rf.neg < 0.5) continue;
        }
        // 垂下來的布料常被看成和服、洋裝；搭在家具上的多半是上衣、外套、褲子
        const scores = Object.fromEntries(['上衣', '外套', '下身'].map((k) => [k, r.byCat[k] || 0]));
        scores['外套'] += 0.08; // 搭在椅背上的多半是外套
        const [category, p] = Object.entries(scores).sort((x, y) => y[1] - x[1])[0];
        if (1 - r.neg > 0.6 && p > 0.3) {
          const sub = [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === category).sort((x, y) => y.p - x.p)[0];
          if (rescued.some((x) => iou(x.box, box) > 0.5)) continue;
          const it = { box, category, confidence: Math.min(1, p), sub, sources: ['furniture-sam'], vec: r.vec, fence: sam.fence };
          rescued.push(it);
          result.push(it);
        }
      } catch (e) { console.warn('家具上的衣服重新判斷失敗：', e.message); }
    }
  }

  // 9. 衣物特寫（一件衣服佔滿整個畫面）：物件偵測常常框不出來。沒人、也沒找到任何衣服時，把整張當成一件判斷
  const GARMENT = ['上衣', '下身', '洋裝連身', '外套', '內衣'];
  if (!hasPerson && !result.some((r) => GARMENT.includes(r.category))) {
    const box = { x1: 0.02, y1: 0.02, x2: 0.98, y2: 0.98 };
    const r = await classifyBox(norm, box);
    const [category, p] = Object.entries(r.byCat).sort((x, y) => y[1] - x[1])[0];
    if (GARMENT.includes(category) && p > 0.5 && 1 - r.neg > 0.7) {
      const sub = [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === category).sort((x, y) => y.p - x.p)[0];
      result = result.filter((x) => area(x.box) < 0.5); // 特寫裡被誤框的局部（領口、印花）不要
      result.push({ box, category, confidence: p, sub, sources: ['closeup'], vec: r.vec });
    }
  }

  // 10. 一堆衣服疊在一起（攤在床上、摺好疊著、塞在行李箱）：Florence 常把整堆當成一件或只找到最上面那件。
  //     沒人入鏡時，用 SAM2 在整張照片撒格點「全部切」，SigLIP 判斷哪些塊是衣服，補上還沒找到的
  //     特寫照（整張就是一件）不切：切出來的只會是領口、口袋這些局部
  if (SAM2_ENABLED && !hasPerson && !result.some((r) => r.sources.includes('closeup'))) {
    try {
      const found = await pileItems(norm, samEnc);
      // 已經找到的框裡面包了兩件以上「夠大」的新找到的 → 那個框其實是整堆，換成逐件的
      //   （領口、標籤這種小塊不算：那是同一件衣服的局部）
      const bigInside = (r) => found.filter((f) => containment(f.box, r.box) > 0.85 && area(f.box) > area(r.box) * 0.05);
      result = result.filter((r) => {
        const ins = bigInside(r);
        return r.strong || r.fence || ins.length < 2 || ins.reduce((a, f) => a + area(f.box), 0) < area(r.box) * 0.4;
      });
      for (const f of found) {
        const dup = result.some((r) => iou(r.box, f.box) > 0.5 ||
          (r.category === f.category && (containment(f.box, r.box) > 0.8 || containment(r.box, f.box) > 0.8)) ||
          // 在已經找到的衣服框裡、又小很多的：多半是那件的局部（領口、口袋、袖子）
          (GARMENT.includes(r.category) && containment(f.box, r.box) > 0.85 && area(f.box) < area(r.box) * 0.25));
        if (!dup) result.push(f);
      }
    } catch (e) { console.warn('整堆衣物逐件切割失敗：', e.message); }
  }

  return {
    hasPerson,
    parse,
    // fence：已經用 SAM2 切好的遮罩，去背時直接拿來限制範圍（只有家具上的衣服有）
    items: result.map(({ box, category, confidence, sub, sources, vec, fence }) => ({ box, category, confidence, sub, sources, vec, ...(fence && { fence }) })),
    debug: { od, grounded, judged: judged.map(({ vec, ranked, r, mask, ...j }) => ({ ...j, sub: j.sub?.zh })) },
  };
}
