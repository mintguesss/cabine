// 輸出某張照片衣物解析候選框的遮罩裁切圖，檢查 SigLIP 實際看到什麼
import fs from 'node:fs';
import { normalizeImage } from '../lib/image.js';
import { getParser, toRawImage } from '../lib/local/models.js';
import { cropFor } from '../lib/local/detect.js';
import sharp from 'sharp';
const [name, label = 'Upper-clothes', out] = process.argv.slice(2);
const norm = await normalizeImage(fs.readFileSync(`testdata/web/${name}.jpg`));
const parse = await (await getParser())(await toRawImage(norm.buf));
console.log(parse.map((p) => p.label).join(','));
const p = parse.find((x) => x.label === label);
const box = { x1: 0, y1: 0, x2: 1, y2: 1 };
await sharp(await cropFor(norm, box, { mask: p.mask })).toFile(out);
