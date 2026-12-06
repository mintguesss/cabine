// 試跑 Florence-2 物件偵測：node try-florence.mjs <model> <task> img...
import { Florence2ForConditionalGeneration, AutoProcessor, RawImage, env } from '@huggingface/transformers';
env.cacheDir = './models';
const [modelId, task, ...imgs] = process.argv.slice(2);
let t = Date.now();
const model = await Florence2ForConditionalGeneration.from_pretrained(modelId, { dtype: process.env.DTYPE || 'fp32' });
const processor = await AutoProcessor.from_pretrained(modelId);
console.log('load', Date.now() - t);
for (const p of imgs) {
  t = Date.now();
  const image = await RawImage.read(p);
  const [taskName, extra = ''] = task.split('|');
  const prompts = processor.construct_prompts(taskName + extra);
  const inputs = await processor(image, prompts);
  const ids = await model.generate({ ...inputs, max_new_tokens: 256, num_beams: 3, do_sample: false });
  const text = processor.batch_decode(ids, { skip_special_tokens: false })[0];
  const res = processor.post_process_generation(text, taskName, image.size);
  const r = res[taskName];
  console.log(p.split('/').pop(), Date.now() - t + 'ms', image.width + 'x' + image.height);
  if (r.bboxes) r.labels.forEach((l, i) => console.log('   ', l, r.bboxes[i].map(Math.round).join(',')));
  else console.log('   ', JSON.stringify(r).slice(0, 300));
}
