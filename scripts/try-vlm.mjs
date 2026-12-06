// 實驗：用 Ollama 的本機視覺語言模型（預設 qwen3-vl:4b）辨識去背後的衣物屬性，和 SigLIP 的結果比較。
// 用法：node scripts/try-vlm.mjs testdata/eval-out/cutouts/*.png
import fs from 'node:fs';
import sharp from 'sharp';
import { CATEGORIES, SUBCATEGORIES, PATTERN_NAMES, MATERIAL_NAMES, STYLE_NAMES } from '../lib/local/taxonomy.js';
import { COLOR_NAMES } from '../lib/colors.js';

const MODEL = process.env.VLM || 'qwen3-vl:4b';
const HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const subs = [...new Set(SUBCATEGORIES.map((s) => s.zh))];

const schema = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: CATEGORIES },
    subcategory: { type: 'string', enum: subs },
    colors: { type: 'array', items: { type: 'string', enum: COLOR_NAMES }, maxItems: 3 },
    pattern: { type: 'string', enum: PATTERN_NAMES },
    material: { type: 'string', enum: MATERIAL_NAMES },
    styles: { type: 'array', items: { type: 'string', enum: STYLE_NAMES }, maxItems: 2 },
    sleeve: { type: 'string', enum: ['無袖', '短袖', '長袖', '不適用'] },
  },
  required: ['category', 'subcategory', 'colors', 'pattern', 'material', 'styles', 'sleeve'],
};

const prompt = `這是一件去背後的衣物照片（可能是平放、掛著或皺的）。請判斷它的屬性，只能從給定的選項中選。
colors 依面積由大到小，最多 3 個；印花、logo 的顏色只有面積明顯時才列。
不確定材質時選最常見的。`;

for (const f of process.argv.slice(2)) {
  const jpg = await sharp(f).flatten({ background: '#ffffff' }).resize(768, 768, { fit: 'inside' }).jpeg({ quality: 88 }).toBuffer();
  const t = Date.now();
  const res = await fetch(`${HOST}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, stream: false, think: false, format: schema, keep_alive: '10m',
      options: { temperature: 0 },
      messages: [{ role: 'user', content: prompt, images: [jpg.toString('base64')] }],
    }),
  });
  const j = await res.json();
  if (!res.ok) { console.log(f, 'ERR', j.error); continue; }
  console.log(f.split(/[\\/]/).pop(), `${Date.now() - t}ms`, j.message.content.replace(/\s+/g, ' '));
}
