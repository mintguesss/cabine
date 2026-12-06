// FashionSigLIP 零樣本分類：圖片與文字放進同一個向量空間，比對最接近的描述。
// 文字向量只算一次就快取起來，之後每張圖只要算一次圖片向量（約 0.15 秒）。
import { getSiglip, RawImage } from './models.js';

const textCache = new Map();

function normalize(arr) {
  let n = 0;
  for (const x of arr) n += x * x;
  n = Math.sqrt(n) || 1;
  return Float32Array.from(arr, (x) => x / n);
}

async function embedTexts(texts) {
  const missing = texts.filter((t) => !textCache.has(t));
  if (missing.length) {
    const { tokenizer, textModel } = await getSiglip();
    for (let i = 0; i < missing.length; i += 32) {
      const batch = missing.slice(i, i + 32);
      const inputs = tokenizer(batch, { padding: 'max_length', truncation: true });
      const { text_embeds } = await textModel(inputs);
      text_embeds.tolist().forEach((v, k) => textCache.set(batch[k], normalize(v)));
    }
  }
  return texts.map((t) => textCache.get(t));
}

/** 圖片向量（輸入 RawImage）。 */
export async function embedImage(image) {
  const { processor, visionModel } = await getSiglip();
  const { image_embeds } = await visionModel(await processor(image));
  return normalize(image_embeds.tolist()[0]);
}

export async function embedImageBuffer(buf) {
  return embedImage(await RawImage.fromBlob(new Blob([buf])));
}

/**
 * 對一組描述打分數，回傳依機率排序的結果。
 * @param imgVec embedImage 的結果
 * @param options Array<{ text: string, ... }>，text 是英文描述，其他欄位原樣帶回
 */
export async function rank(imgVec, options, scale = 100) {
  const vecs = await embedTexts(options.map((o) => o.text));
  const logits = vecs.map((v) => {
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i] * imgVec[i];
    return s * scale;
  });
  const m = Math.max(...logits);
  const e = logits.map((x) => Math.exp(x - m));
  const sum = e.reduce((a, b) => a + b, 0);
  return options
    .map((o, i) => ({ ...o, p: e[i] / sum, sim: logits[i] / scale }))
    .sort((a, b) => b.p - a.p);
}

/** 預先算好常用描述的文字向量。 */
export async function precompute(texts) {
  await embedTexts([...new Set(texts)]);
}
