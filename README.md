<p align="center">
  <img src="public/icons/icon.svg" width="88" height="88" alt="Cabine">
</p>

<h1 align="center">Cabine</h1>

<p align="center">
  <b>Your wardrobe, curated by AI that runs on your own computer.</b><br>
  Photograph your clothes. Get clean product shots, daily outfits and a virtual try-on.<br>
  Free, private, offline-capable.
</p>

<p align="center">
  <a href="https://mintguesss.github.io/cabine/"><b>Live demo</b></a> ·
  <a href="#install">Install</a> ·
  <a href="README.zh-TW.md">繁體中文</a>
</p>

<p align="center"><sub>The demo runs in your browser: try recognition on sample photos, today's outfits and saved try-ons. No sign-up.</sub></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1c1813?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-22.9%2B-1c1813?style=flat-square" alt="Node 22.9+">
  <a href="https://github.com/mintguesss/cabine/pkgs/container/cabine"><img src="https://img.shields.io/badge/docker-ghcr.io-1c1813?style=flat-square" alt="Docker image"></a>
  <img src="https://img.shields.io/badge/PWA-installable-1c1813?style=flat-square" alt="Installable PWA">
</p>

<br>

<p align="center">
  <img src="docs/images/screens.jpg" width="100%" alt="Closet, photo recognition, today's outfits and virtual try-on">
</p>

<br>

<table>
<tr>
<td width="33%" valign="top"><b>Runs on your machine</b><br><sub>Recognition, cut-outs, product shots and try-on all use open models on your own PC.</sub></td>
<td width="33%" valign="top"><b>Free</b><br><sub>No account, no subscription, no API key. An optional Claude engine is there if you want it.</sub></td>
<td width="33%" valign="top"><b>Private</b><br><sub>Your photos and your closet never leave the computer. Works offline after the first start.</sub></td>
</tr>
</table>

## What it does

### Add clothes from any photo

<img src="docs/images/product-shot.jpg" align="right" width="46%" alt="A phone photo of a coat on a hanger becomes a clean product shot">

Snap the bed, the chair, a mirror selfie or a stuffed suitcase. Cabine finds every piece, cuts it out and names it: type, colour, pattern, material, warmth and season.

- Many photos at once, a shop link, or **Share → Cabine** from your phone
- One photo with five garments becomes five items, even when you're wearing them
- **Product shots**: each piece is redrawn as a flat, front-facing catalog photo in the background (about 7 s). The original stays, one tap switches back
- Similar to something you already own? It asks before you buy a duplicate

<br clear="right">

### Know what to wear today

Outfits from clothes you actually own, picked for the local weather, your calendar and the occasion, with the reasons spelled out.

- Adds a light layer when the morning is much colder than the afternoon
- Learns from thumbs up / down and from what you really wear
- **Week plan** with as few repeats as possible, and a **packing list** for trips that reuses pieces day to day
- A morning notification with the weather and today's look
- Tap **Wear today** to log it; the **wear log** and calendar keep the history

### Try it on before you get dressed

<img src="docs/images/try-on.jpg" align="right" width="46%" alt="A full-body photo and the same person wearing a charcoal coat outfit">

Upload one full-body photo, then tap **Try on** on any outfit (10–20 s on a 12 GB GPU). Face, hair, pose and background stay; only the clothes change. *Best of 3* draws three versions and keeps the closest. Save a favourite as the outfit's cover.

It shows whether an outfit *looks* right together, not whether it fits. Underwear is never tried on.

<br clear="right">

### Take care of the wardrobe

- **Laundry**: set how many wears before a wash (outerwear 3, everything else 1 by default); pieces in the wash are left out of suggestions until they're back
- **Closet check-up**: cost per wear, utilisation, pieces you haven't touched in months, and what the wardrobe is missing
- **Wishlist**: see how many of your pieces a new item goes with, and try it on, before buying
- **Sizes**: size charts read from shop pages, a suggested size for your fit, try-ons of the sizes you're torn between
- **Family**: separate closets, history and try-on photos for everyone in the house
- **Backup**: the whole wardrobe as one file, plus a weekly automatic copy

English and Traditional Chinese, light and dark, and two looks: *Boutique* (ink and gold) or *Classic* (clean white).

## Install

| | You need | You get |
|---|---|---|
| **Wardrobe** | Any PC with Node.js 22.9+ (Windows, macOS, Linux) | Recognition, cut-outs, outfits, planning. About 3.5 GB of models |
| **+ Product shots and try-on** | NVIDIA GPU with 12 GB VRAM, about 25 GB of disk | FLUX.2 [klein] 4B. Tested on an RTX 4070 Ti |

**Windows**

```powershell
git clone https://github.com/mintguesss/cabine.git
cd cabine
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
npm start
```

**macOS / Linux**

```bash
git clone https://github.com/mintguesss/cabine.git
cd cabine
bash scripts/setup.sh
npm start
```

Then open **http://localhost:3187**. The setup script installs the packages, writes `.env` for your GPU and asks whether to add the optional FLUX model. The first start downloads the recognition models from Hugging Face; after that it works offline.

<details>
<summary><b>Docker</b> (recognition on the CPU, no product shots or try-on)</summary>

<br>

```bash
docker run -d -p 3187:3187 -e APP_PASSWORD=pick-one \
  -v ./data:/app/data -v ./models:/app/models ghcr.io/mintguesss/cabine
```

or `APP_PASSWORD=pick-one docker compose up -d` from a clone. Images are published for amd64 and arm64. Inside a container every connection looks local, so **set `APP_PASSWORD`** if anyone else can reach the port.

</details>

<details>
<summary><b>Other GPUs</b> (AMD, Apple Silicon)</summary>

<br>

Recognition uses DirectML on Windows (NVIDIA, AMD or Intel) and the CPU on macOS and Linux. The FLUX worker runs on CUDA, and also tries AMD GPUs through ROCm on Linux and Apple Silicon through MPS (24 GB+ unified memory). **The ROCm and MPS paths are untested on real hardware.** Run `npm run flux:check` after installing: it renders a small test image and prints the device, precision and speed. Force them with `FLATTEN_DEVICE=cuda|mps|cpu` and `FLATTEN_DTYPE=bf16|fp16|fp32`, and please open an issue with the output.

</details>

## On your phone

Cabine is a PWA served from your computer. On the same Wi-Fi open `http://<your-pc-ip>:3187` and choose *Add to Home Screen*.

Away from home, use a private network such as **Tailscale** (no password needed; addresses count as private) or a **Cloudflare Tunnel** (set `APP_PASSWORD` first). Installing the app and morning notifications need HTTPS: `tailscale serve` provides it, and Cloudflare Tunnel is HTTPS already. On iPhone, notifications work once Cabine is on the Home Screen (iOS 16.4+).

## How it works

```mermaid
flowchart LR
  A[Photo] --> B[Florence-2<br>find items]
  B --> C[FashionSigLIP<br>type, colour, material]
  B --> D[SegFormer + BiRefNet + SAM 2<br>clean cut-out]
  D --> E[FLUX.2 klein<br>product shot]
  E --> F[Outfit rules<br>weather, calendar, taste]
  E --> G[FLUX.2 klein<br>try-on]
```

Recognition runs in Node.js with [transformers.js](https://github.com/huggingface/transformers.js); FLUX runs in a small Python worker that listens on 127.0.0.1 only and starts on demand. All models allow commercial use.

On the bundled test sets detection finds **94.8%** of the garments in 39 outfit and flat-lay photos, and **93.5%** in 42 real-life shots (beds, rugs, hangers, chairs, mirror selfies). It still struggles with garments barely in frame, knits the same colour as the background, and neat folded stacks.

<details>
<summary><b>Models</b></summary>

<br>

| Step | Model | License |
|---|---|---|
| Find items | Florence-2 base | MIT |
| Classify | Marqo FashionSigLIP | Apache-2.0 |
| Separate worn clothes from skin | SegFormer clothes | MIT |
| Cut out | BiRefNet lite | MIT |
| Isolate one piece, split piles | SAM 2.1 small | Apache-2.0 |
| Product shots, try-on | FLUX.2 [klein] 4B | Apache-2.0 |

**Product shots** send the cut-out to FLUX.2 [klein] with a per-category prompt. The model *redraws* the garment, so prints, text and texture can drift: the cut-out and the original are always kept, and you can regenerate.

**Try-on** uses multi-reference editing: your photo first, then the garments from the inner to the outer layer. About 10 s at 864×1200 on an RTX 4070 Ti; repeat combinations are cached. Your face and skin are pasted back from the original photo so they never change.

To fit in 12 GB, the 8 GB text encoder is loaded only for new prompts and the transformer is stored in fp8 (`FLATTEN_FP8=off` for bf16 on 16 GB+ cards).

</details>

<details>
<summary><b>Configuration</b> (<code>.env</code>)</summary>

<br>

| Variable | Default | |
|---|---|---|
| `APP_PASSWORD` | — | Login password. Without it only localhost, LAN and Tailscale connections are allowed |
| `PORT` | `3187` | |
| `ML_DEVICE` | `cpu` | `dml` runs recognition on the GPU (Windows DirectML) |
| `DML_DEVICE_ID` | `1` | Which GPU. Laptops usually need `1` for the discrete GPU; a desktop with one card uses `0` |
| `ML_DEVICE_<MODEL>` | — | Per-model override, e.g. `ML_DEVICE_SAM2=cpu` (FLORENCE, SIGLIP, BIREFNET, PARSER, SAM2) |
| `ML_DTYPE_<MODEL>` | fp16 on GPU | e.g. `ML_DTYPE_SAM2=fp32`. Florence stays fp32 |
| `SAM2` | on | `off` saves about 200 MB of VRAM |
| `LOCAL_ENGINE` | on | `off` skips the local recognition models (Claude-only servers) |
| `ANTHROPIC_API_KEY` | — | Enables the optional Claude engine |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | |
| `CLAUDE_BUDGET_USD` | unlimited | Hard spending cap; usage is logged in `data/claude-usage.json` |
| `DATA_DIR` | `data/` | Where the closet and images live |
| `FLATTEN` | on | `off` disables product shots and try-on |
| `FLATTEN_SIZE` / `FLATTEN_STEPS` | `768` / `4` | Product shot size and steps |
| `TRYON_AREA` | `1048576` | Try-on pixel count (about 1 MP) |
| `FLATTEN_FP8` | on | `off` for bf16 weights (16 GB+ cards) |
| `FLATTEN_OFFLOAD` | `auto` | Keeps FLUX on the GPU with 16 GB+, offloads to the CPU below that |
| `FLATTEN_DEVICE` / `FLATTEN_DTYPE` | `auto` | See *Other GPUs* |
| `LOCALDECK_URL` | `http://127.0.0.1:8800` | Asks [LocalDeck](https://github.com/mintguesss/localdeck) for GPU memory before drawing, if it is running; `off` never asks |
| `PUBLIC_URL` | — | HTTPS address shown to phones on plain http (found from `tailscale serve` automatically) |
| `VAPID_SUBJECT` | `mailto:cabine@users.noreply.github.com` | Contact sent to browser push services |

</details>

<details>
<summary><b>Optional Claude engine</b></summary>

<br>

Set `ANTHROPIC_API_KEY` and switch the engine in Settings for more detailed descriptions, or to host on a machine without a GPU (add `LOCAL_ENGINE=off`). One call per photo finds the items and writes the attributes; cut-out and colour still run locally. In a test of 11 photos it cost US$0.0011–0.0022 per photo. `CLAUDE_BUDGET_USD` caps spending.

</details>

## Privacy

- Photos are processed on your computer. Nothing is uploaded unless you turn on the Claude engine, and then only the photo being analysed.
- Weather sends rounded coordinates to Open-Meteo, only when you locate or plan a trip.
- Shop links are fetched by your server; private and LAN addresses are refused.
- Your calendar link stays in `data/`; only today's event titles are read.
- Notifications go through your browser's push service, end-to-end encrypted.

## Development

```bash
npm test             # outfit rules, packing, laundry, translations (no models, under a second)
npm run test:e2e     # the whole app in a headless browser, plus the demo build
npm run eval         # detection accuracy on testdata/
```

Vanilla JS modules, no build step. Chinese strings in the code are the translation keys; `public/js/i18n/en.js` maps them to English, so adding a language means copying that file. CI runs the tests, a smoke test and the Docker build; pushing to `main` redeploys the [demo](https://mintguesss.github.io/cabine/), and a `v*` tag publishes the Docker image.

Contributions are welcome, especially new languages, test photos with clear licences of things the detector gets wrong, and reports from AMD or Apple Silicon machines.

## License

[MIT](LICENSE). Models are downloaded from Hugging Face under their own licences, all of which allow commercial use. The clothes in the demo and the screenshots are not real products and the person is not a real person: both were generated locally with FLUX.2 [klein].
