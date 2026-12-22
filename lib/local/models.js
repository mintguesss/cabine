// 本機模型載入（第一次會從 Hugging Face 下載到 models/，之後離線可用）。
// 全部免費、在自己電腦上跑：
//   Florence-2（MIT）           找出照片中的物品
//   Marqo-FashionSigLIP（Apache）判斷衣物種類、花紋、材質、風格、顏色
//   BiRefNet lite（MIT）         去背
//   SegFormer clothes（MIT）     穿在身上時，分出上衣／褲子／皮膚，避免把身體一起切下來
//   SAM2.1 small（Apache）       依框分割出「這一件」，把黏在旁邊的床單、袋子去掉
import {
  env, RawImage, pipeline, AutoProcessor, AutoTokenizer,
  Florence2ForConditionalGeneration, SiglipTextModel, SiglipVisionModel, Sam2Model,
} from '@huggingface/transformers';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

env.cacheDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'models');

const FLORENCE = process.env.FLORENCE_MODEL || 'onnx-community/Florence-2-base-ft';
const SIGLIP = 'Marqo/marqo-fashionSigLIP';
const BIREFNET = 'onnx-community/BiRefNet_lite-ONNX';
const PARSER = 'Xenova/segformer_b2_clothes';
const SAM2 = process.env.SAM2_MODEL || 'onnx-community/sam2.1-hiera-small-ONNX';
export const SAM2_ENABLED = process.env.SAM2 !== 'off';

// 運算裝置：ML_DEVICE=dml 用顯示卡（Windows DirectML），DML_DEVICE_ID 選第幾張卡（有內顯時獨顯通常是 1）
// 個別模型可用 ML_DEVICE_<名稱>=cpu 覆寫，例如 ML_DEVICE_FLORENCE=cpu
// 精度：顯示卡上用 fp16（BiRefNet 從 3.4 秒降到 0.1～0.4 秒，遮罩 IoU 0.9998），CPU 上 fp16 反而慢所以用 fp32。
// 個別模型可用 ML_DTYPE_<名稱>=fp32 覆寫。
// Florence 試過 fp16：測試集多 2 個誤判、也沒變快，所以維持 fp32
const FP16_ON_GPU = new Set(['birefnet', 'parser', 'sam2']);
function deviceFor(name) {
  const N = name.toUpperCase();
  // BiRefNet 預設跑 CPU：在 DirectML 上它一個就吃掉約 7GB 顯示記憶體（ONNX Runtime 用過就不還），
  // 12GB 卡會和試穿、商品圖的 FLUX 搶記憶體，兩邊都慢好幾倍（辨識 8 秒變 60～80 秒）。CPU 上一張多 3～4 秒。
  // 顯示卡很大的話可以設 ML_DEVICE_BIREFNET=dml 改回來
  const fallback = name === 'birefnet' ? 'cpu' : process.env.ML_DEVICE;
  const d = (process.env['ML_DEVICE_' + N] || fallback || 'cpu').toLowerCase();
  const gpu = d === 'dml';
  let dtype = process.env['ML_DTYPE_' + N] || (gpu && FP16_ON_GPU.has(name) ? 'fp16' : 'fp32');
  // Florence 的 fp16 decoder_model_merged 檔案本身有問題，要試 fp16 時解碼器維持 fp32
  if (name === 'florence' && dtype === 'fp16') dtype = { embed_tokens: 'fp16', vision_encoder: 'fp16', encoder_model: 'fp16', decoder_model_merged: 'fp32' };
  // BiRefNet 在 CPU 上每跑一張就多佔約 8GB 記憶體、而且不還（ONNX Runtime 的記憶體池）：跑兩張就 17GB。
  // 關掉記憶體池：用完就還，每張多約 1 秒，結果一樣
  if (!gpu) return { device: 'cpu', dtype, ...(name === 'birefnet' ? { session_options: { enableCpuMemArena: false } } : {}) };
  const deviceId = Number(process.env.DML_DEVICE_ID ?? 1);
  return { device: 'dml', dtype, session_options: { executionProviders: [{ name: 'dml', deviceId }] } };
}
export const deviceInfo = () => Object.fromEntries(['florence', 'siglip', 'birefnet', 'parser', 'sam2'].map((n) => [n, deviceFor(n).device]));

const cache = new Map();
function once(key, fn) {
  if (!cache.has(key)) cache.set(key, fn().catch((e) => { cache.delete(key); throw e; }));
  return cache.get(key);
}

export const getFlorence = () => once('florence', async () => ({
  model: await Florence2ForConditionalGeneration.from_pretrained(FLORENCE, deviceFor('florence')),
  processor: await AutoProcessor.from_pretrained(FLORENCE),
}));

// 文字的部分固定用 CPU，和看圖的部分分開存：釋放顯示卡時不用跟著重新載入
const getSiglipText = () => once('siglip-text', async () => ({
  tokenizer: await AutoTokenizer.from_pretrained(SIGLIP),
  textModel: await SiglipTextModel.from_pretrained(SIGLIP, { dtype: 'fp32' }),
}));
export const getSiglip = () => once('siglip', async () => ({
  ...(await getSiglipText()),
  processor: await AutoProcessor.from_pretrained(SIGLIP),
  visionModel: await SiglipVisionModel.from_pretrained(SIGLIP, deviceFor('siglip')),
}));

export const getBgRemover = () => once('birefnet', () => pipeline('background-removal', BIREFNET, deviceFor('birefnet')));
export const getSam2 = () => once('sam2', async () => ({
  model: await Sam2Model.from_pretrained(SAM2, deviceFor('sam2')),
  processor: await AutoProcessor.from_pretrained(SAM2),
}));
// 衣物解析：回傳和 image-segmentation pipeline 一樣的 [{ label, score, mask: RawImage }]。
// 內建 pipeline 的後處理每個像素都透過 Proxy 讀 tensor.data（每張照片約 0.6 秒），這裡改成先取出陣列再跑。
export const getParser = () => once('parser', async () => {
  const p = await pipeline('image-segmentation', PARSER, deviceFor('parser'));
  const parse = async (image) => {
    const output = await p.model(await p.processor([image]));
    const { segmentation, labels } = p.processor.image_processor
      .post_process_semantic_segmentation(output, [[image.height, image.width]])[0];
    const seg = segmentation.data;
    const [h, w] = segmentation.dims;
    const masks = new Map(labels.map((l) => [l, new Uint8ClampedArray(seg.length)]));
    for (let i = 0; i < seg.length; i++) masks.get(seg[i])[i] = 255;
    return labels.map((l) => ({ score: null, label: p.model.config.id2label[l], mask: new RawImage(masks.get(l), w, h, 1) }));
  };
  parse.model = p.model;
  return parse;
});

/** 預先載入全部模型（伺服器啟動時在背景呼叫，第一次辨識就不用等）。 */
export async function warmup(log = () => {}) {
  const t = Date.now();
  await Promise.all([getFlorence(), getSiglip(), getBgRemover(), getParser(), SAM2_ENABLED ? getSam2() : null]);
  log(`本機模型載入完成（${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
}

/**
 * 把放在顯示卡上、暫時用不到的辨識模型放掉（下次要用時會自動重新載入，幾秒）。
 * DirectML 的模型用過就一直佔著顯示記憶體（約 4GB），12GB 的卡試穿時會不夠：
 * 不夠的部分被 Windows 搬到系統記憶體，15 秒的試穿變成 150 秒以上。
 * 一定要在 serial 佇列裡呼叫（沒有別人正在辨識）。回傳放掉了哪幾個。
 */
// 衣物解析（parser）平常不放：試穿前後都要用，而且只佔 0.8GB。問文字模型時差這一點就放不下，才連它一起放（all）
const RELEASABLE = { florence: (m) => m.model, siglip: (m) => m.visionModel, sam2: (m) => m.model };
export async function releaseGpuModels({ all = false } = {}) {
  if (process.env.ML_KEEP_LOADED === 'on') return [];
  const done = [];
  for (const [name, modelOf] of Object.entries(all ? { ...RELEASABLE, parser: (m) => m.model } : RELEASABLE)) {
    if (!cache.has(name) || deviceFor(name).device !== 'dml') continue;
    const loaded = await cache.get(name).catch(() => null);
    cache.delete(name);
    if (loaded) { await modelOf(loaded).dispose(); done.push(name); }
  }
  return done;
}

export async function toRawImage(buf) {
  return RawImage.fromBlob(new Blob([buf]));
}
export { RawImage };
