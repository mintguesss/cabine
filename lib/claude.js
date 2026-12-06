// Claude 辨識（選用）：一張照片只呼叫一次 Claude Haiku 5.5，同時拿到每件衣物的框和屬性。
// 去背、量色仍在本機做（不需要 GPU），所以可以部署在沒有顯示卡的雲端主機上。
// 每次呼叫都記錄 token 用量與估計花費，超過 CLAUDE_BUDGET_USD 就拒絕再呼叫。
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { COLOR_NAMES } from './colors.js';
import { CATEGORIES, SUBCATEGORIES, PATTERN_NAMES, MATERIAL_NAMES, STYLE_NAMES, OCCASIONS, SEASONS } from './local/taxonomy.js';
import { DATA_DIR } from './store.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
// 每百萬 token 的美金價格（Claude Haiku 5.5，提示在 10 萬 token 以內）
const PRICE = { input: 0.10, output: 0.50 };
const BUDGET = Number(process.env.CLAUDE_BUDGET_USD || 0); // 0 = 不限制
const USAGE_FILE = path.join(DATA_DIR, 'claude-usage.json');

export class AIError extends Error {}

let client;
const getClient = () => (client ||= new Anthropic());

export function claudeAvailable() {
  return !!process.env.ANTHROPIC_API_KEY || !!process.env.ANTHROPIC_AUTH_TOKEN;
}

// ---------- 用量與花費 ----------
function readUsage() {
  try { return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch { return { calls: 0, input: 0, output: 0, usd: 0 }; }
}
function addUsage(u) {
  const cur = readUsage();
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  const usd = (input * PRICE.input + (u.output_tokens || 0) * PRICE.output) / 1e6;
  const next = { calls: cur.calls + 1, input: cur.input + input, output: cur.output + (u.output_tokens || 0), usd: cur.usd + usd };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(USAGE_FILE, JSON.stringify(next, null, 1));
  return { thisCall: usd, total: next.usd };
}
export function usageSummary() {
  const u = readUsage();
  return { ...u, usd: +u.usd.toFixed(4), budget: BUDGET || null, model: MODEL };
}

// ---------- 輸出格式 ----------
const SUB_HINT = CATEGORIES.map((c) => `${c}：${[...new Set(SUBCATEGORIES.filter((s) => s.category === c).map((s) => s.zh))].join('、')}`).join('\n');

const ItemSchema = z.object({
  x_min: z.number(), y_min: z.number(), x_max: z.number(), y_max: z.number(),
  role: z.enum(['主要', '背景', '被遮住']).describe('主要＝照片要拍的衣物；背景＝順便入鏡的；被遮住＝大半被壓住或切掉'),
  worn_by_person: z.boolean(),
  name: z.string().describe('繁體中文名稱：顏色＋特徵＋品項，例如「黑色刺繡棒球外套」'),
  category: z.enum(CATEGORIES),
  subcategory: z.string().describe('具體品項，盡量用清單裡的名稱'),
  colors: z.array(z.object({ name: z.enum(COLOR_NAMES), share: z.number() })).describe('主色排第一，最多 3 個；請校正室內黃光造成的偏色'),
  pattern: z.enum(PATTERN_NAMES),
  material: z.enum([...MATERIAL_NAMES, '其他']),
  styles: z.array(z.enum(STYLE_NAMES)).describe('1~3 個'),
  sleeve: z.enum(['無袖', '短袖', '長袖', '不適用']),
  warmth: z.number().describe('保暖度 1 很薄 ~ 5 很保暖'),
  formality: z.number().describe('正式度 1 居家運動 ~ 5 正式禮服'),
  seasons: z.array(z.enum(SEASONS)),
  occasions: z.array(z.enum(OCCASIONS)),
  visible_underwear: z.boolean().describe('內衣類是否可外露穿搭（運動內衣、bralette）；非內衣填 false'),
});
const ResultSchema = z.object({ items: z.array(ItemSchema) });

const SYSTEM = `You catalog clothing for a personal digital wardrobe app in Taiwan. Users photograph their own clothes casually: laid on a bed or floor, hanging, piled, or worn. Lighting is often warm indoor light.

Find every distinct wearable item and return a bounding box plus attributes for each.
- Each garment separately. A pair of shoes / socks / earrings is ONE item; box both pieces together.
- Underwear and sleepwear count (category 內衣).
- Ignore furniture, bedding, hangers, bodies, packaging.
- role: 主要 for what the photo is clearly about; 背景 for items that just happen to be in frame; 被遮住 for items mostly hidden.
- Boxes: pixel coordinates on the image as given, origin top-left. Tight but include sleeves, straps, hems and shoe tips.
- Colors: name the true fabric color as it would look in daylight, correcting for yellow indoor light.
- Write all text in Traditional Chinese (Taiwan usage).

Subcategory names to prefer:
${SUB_HINT}`;

/**
 * 一次辨識整張照片。
 * @param norm normalizeImage 的結果
 * @returns {Promise<{items: Array, cost: {thisCall:number,total:number}}>}
 */
export async function analyzeWithClaude(norm) {
  if (!claudeAvailable()) throw new AIError('沒有設定 Claude API 金鑰（.env 的 ANTHROPIC_API_KEY）');
  if (BUDGET && readUsage().usd >= BUDGET) throw new AIError(`已達 Claude 花費上限 US$${BUDGET}（可在 .env 調整 CLAUDE_BUDGET_USD）`);

  const { data: jpg, info } = await sharp(norm.buf).resize(1568, 1568, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });

  let res;
  try {
    res = await getClient().messages.parse({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'medium', format: zodOutputFormat(ResultSchema) },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpg.toString('base64') } },
          { type: 'text', text: `這張照片是 ${info.width}×${info.height} 像素。請找出所有衣物並填寫屬性。` },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AIError('Claude API 金鑰無效');
    if (err instanceof Anthropic.RateLimitError) throw new AIError('Claude API 請求太頻繁，請稍後再試');
    if (err instanceof Anthropic.APIError) throw new AIError(`Claude API 錯誤 ${err.status ?? ''}：${err.message}`);
    throw err;
  }
  const cost = addUsage(res.usage);
  if (res.stop_reason === 'refusal') throw new AIError('這張照片無法辨識（被安全機制拒絕）');
  if (res.stop_reason === 'max_tokens') throw new AIError('辨識結果太長被截斷，請換一張物品少一點的照片');
  if (!res.parsed_output) throw new AIError('Claude 回傳的格式無法解析');

  const W = info.width, H = info.height;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
  const items = res.parsed_output.items.map((it) => ({
    box: {
      x1: Math.max(0, Math.min(it.x_min, it.x_max)) / W, x2: Math.min(W, Math.max(it.x_min, it.x_max)) / W,
      y1: Math.max(0, Math.min(it.y_min, it.y_max)) / H, y2: Math.min(H, Math.max(it.y_min, it.y_max)) / H,
    },
    role: it.role,
    wornByPerson: it.worn_by_person,
    attrs: {
      name: it.name,
      category: it.category,
      subcategory: it.subcategory,
      colors: it.colors.slice(0, 3).map((c) => ({ name: c.name, share: Math.round(c.share * 100) / 100 })),
      pattern: it.pattern,
      material: it.material,
      styles: it.styles.slice(0, 3),
      sleeve: it.sleeve === '不適用' ? null : it.sleeve,
      warmth: clamp(it.warmth, 1, 5),
      formality: clamp(it.formality, 1, 5),
      seasons: it.seasons,
      occasions: it.occasions,
      visible: it.category === '內衣' ? it.visible_underwear : true,
    },
  })).filter((it) => (it.box.x2 - it.box.x1) * (it.box.y2 - it.box.y1) > 0.002);
  return { items, cost };
}
