import { SiglipTextModel, SiglipVisionModel, AutoTokenizer, AutoProcessor, RawImage, pipeline, env } from '@huggingface/transformers';
env.cacheDir = './models';
const id = 'Marqo/marqo-fashionSigLIP';
let t = Date.now();
const tokenizer = await AutoTokenizer.from_pretrained(id);
const textModel = await SiglipTextModel.from_pretrained(id, { dtype: 'fp32' });
const processor = await AutoProcessor.from_pretrained(id);
const visionModel = await SiglipVisionModel.from_pretrained(id, { dtype: 'fp32' });
console.log('siglip load', Date.now() - t);
const texts = ['a striped t-shirt', 'black trousers', 'white sneakers', 'a book', 'a dress', 'a handbag'];
const ti = tokenizer(texts, { padding: 'max_length', truncation: true });
const { text_embeds } = await textModel(ti);
console.log('text dims', text_embeds.dims);
const norm = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const T = text_embeds.tolist().map(norm);
for (const p of process.argv.slice(2)) {
  t = Date.now();
  const image = await RawImage.read(p);
  const { image_embeds } = await visionModel(await processor(image));
  const I = norm(image_embeds.tolist()[0]);
  const logits = T.map((v) => 100 * v.reduce((s, x, i) => s + x * I[i], 0));
  const m = Math.max(...logits); const e = logits.map((x) => Math.exp(x - m)); const s = e.reduce((a, b) => a + b);
  console.log(p.split('/').pop(), Date.now() - t + 'ms', texts.map((x, i) => `${x}:${(e[i] / s).toFixed(2)}`).join(' '));
}
t = Date.now();
const bg = await pipeline('background-removal', 'onnx-community/BiRefNet_lite-ONNX', { dtype: 'fp32' });
console.log('birefnet load', Date.now() - t); t = Date.now();
const out = await bg(process.argv[2]);
console.log('birefnet run', Date.now() - t, JSON.stringify((Array.isArray(out) ? out[0] : out).dims ?? [out.width, out.height, out.channels]));
