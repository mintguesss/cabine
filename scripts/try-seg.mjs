import { pipeline, env } from '@huggingface/transformers';
import sharp from 'sharp';
env.cacheDir = './models';
const [model, ...imgs] = process.argv.slice(2);
let t = Date.now();
const seg = await pipeline('image-segmentation', model, { dtype: 'fp32' });
console.log('load', Date.now() - t);
const PAL = [[230,25,75],[60,180,75],[255,225,25],[0,130,200],[245,130,48],[145,30,180],[70,240,240],[240,50,230],[210,245,60],[250,190,212],[0,128,128],[220,190,255],[170,110,40],[128,0,0],[170,255,195],[128,128,0],[0,0,128],[128,128,128]];
for (const p of imgs) {
  t = Date.now();
  const out = await seg(p);
  const W = out[0].mask.width, H = out[0].mask.height;
  const rgb = Buffer.alloc(W * H * 3);
  const summary = [];
  out.forEach((o, k) => {
    let n = 0; const c = PAL[k % PAL.length];
    for (let i = 0; i < W * H; i++) if (o.mask.data[i] > 127) { rgb[i*3]=c[0]; rgb[i*3+1]=c[1]; rgb[i*3+2]=c[2]; n++; }
    summary.push(`${o.label}:${(n / (W * H) * 100).toFixed(1)}%`);
  });
  console.log(p.split('/').pop(), Date.now() - t + 'ms', summary.join(' '));
  const name = p.split('/').pop().replace('.jpg', '');
  const base = await sharp(p).resize(W, H).toBuffer();
  const overlay = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  await sharp(base).composite([{ input: overlay, blend: 'over', opacity: 0.6 }]).jpeg().toFile(`scripts/out-seg-${name}.jpg`);
}
