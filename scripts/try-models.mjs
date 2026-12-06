// 試跑本機模型：Grounding DINO 偵測、FashionSigLIP 分類、BiRefNet 去背
import { pipeline, env, AutoProcessor, AutoModelForZeroShotObjectDetection, RawImage } from '@huggingface/transformers';
env.cacheDir = './models';
const imgPath = process.argv[2];
let t = Date.now();
const id = 'onnx-community/grounding-dino-tiny-ONNX';
const processor = await AutoProcessor.from_pretrained(id);
const model = await AutoModelForZeroShotObjectDetection.from_pretrained(id, { dtype: process.argv[3] || 'q8' });
console.log('dino load', Date.now() - t); t = Date.now();
const image = await RawImage.read(imgPath);
const text = 'shirt. sweater. jacket. pants. skirt. dress. shoes. bag. hat. belt. sunglasses. watch. book.';
const inputs = await processor(image, text);
const outputs = await model(inputs);
const [res] = processor.post_process_grounded_object_detection(outputs, inputs.input_ids, { box_threshold: 0.2, text_threshold: 0.2, target_sizes: [image.size.reverse()] });
console.log('dino run', Date.now() - t, image.width, image.height);
res.labels.forEach((l, i) => console.log('  ', l, res.scores[i].toFixed(2), res.boxes[i].map(Math.round).join(',')));
