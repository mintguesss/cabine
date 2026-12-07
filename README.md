# Cabine

**English** · [繁體中文](README.zh-TW.md)

**A local-first AI wardrobe.** Snap your clothes, and Cabine finds each piece, cuts it out, redraws it as a clean product shot, suggests outfits from what you actually own, and lets you try them on your own photo. Every model runs on your own computer: free, offline-capable, and your photos never leave the machine.

**[Try the online demo →](https://mintguesss.github.io/cabine/)** (a sample closet; outfit ideas, packing lists and the journal work in your browser. Adding clothes and try-on need an install.)

![Snap a photo → clean product shot → outfit ideas → try it on](docs/images/hero.jpg)

<sub>Garment photos from Wikimedia Commons (see [credits](docs/CREDITS.md)). The person is not real: the photo was generated locally with FLUX.2 [klein].</sub>

## Features

- **Add clothes from any photo**: camera, gallery (many at once), a shop link, or *Share → Cabine* from your phone's gallery or a shopping app (Android, once installed; on iPhone through a [Shortcut](docs/ios-shortcut.md)). One photo with five garments becomes five items, even when you're wearing them. A pile on the bed or a stuffed suitcase gets split piece by piece. Missed something? Draw a box around it.
- **Clean product shots**: wrinkled, folded, hung on a chair? FLUX.2 [klein] 4B redraws each item as a flat, front-facing catalog photo (~7 s each, runs in the background). The original photo and the cut-out are kept, so you can switch back.
- **Virtual try-on**: upload one full-body photo of yourself, then tap *Try on* on any outfit or single item (~10–20 s). Face, hair, pose and background stay; only the clothes change. *Best of 3* mode draws three versions and keeps the one closest to your clothes. When uploading, the photo is framed around you automatically (drag or pinch to adjust). Save a try-on you like as the outfit's cover.
- **Outfit ideas from your own closet**: picks by local weather (Open-Meteo, no sign-up), occasion and style, with the reasons spelled out. On days with a big morning-to-evening temperature swing it adds a light layer you can take off. Pin a piece you want to wear, shuffle, save favorites, log what you wore. Thumbs up / down and what you actually wear teach it your taste.
- **Calendar-aware**: paste a private iCal (.ics) link and today's events pick the occasion ("client meeting" → work, "wedding" → formal).
- **Week plan**: seven days of outfits from the forecast and your calendar, with as few repeats as possible.
- **Packing list**: pick a city, dates and occasion; Cabine reads the forecast for each day and plans outfits that reuse as few pieces as possible, plus a checklist (umbrella, socks, sunscreen…).
- **Daily outfit notification**: a push message each morning with the weather and today's outfit.
- **Laundry**: mark a piece as *in the wash* and it's left out of suggestions and packing lists until it's back. After a few wears (2 for tops, 5 for jeans) Cabine asks whether it's time to wash.
- **Share an outfit**: one tap turns an outfit into an image for your phone's share sheet (or a download on desktop).
- **Family**: everyone in the house gets their own closet, suggestions, wear history, try-on photo and calendar on the same server.
- **Backup**: download the whole wardrobe (items, photos, outfits, history) as one file and restore it on a new machine. A weekly automatic backup is kept in `data/backups/` (last 4).
- **Closet check-up**: utilization, cost per wear (add a price), pieces you haven't worn in months, and an archive for things to sell or donate.
- **Wishlist**: save things you're thinking of buying (a shop link is easiest). Each one shows how many pieces in your closet it goes with, a few outfits with it, whether it fills a gap or duplicates something you own, and a try-on. *Bought it* moves it into your closet.
- **Sizes**: enter your height and measurements once. Size charts are read from shop pages when they're plain tables, or paste / type one yourself; Cabine suggests a size for your preferred fit and can draw try-ons of the sizes you're torn between (snug / regular / roomy).
- **Where the money went**: spending by store and brand, and where the pieces you actually wear come from.
- **Duplicate warning**: adding something very similar to what you already own (same type, close color) gets a "same piece?" prompt, which also works for shop links before you buy.
- **Journal**: outfit calendar, most-worn and long-forgotten pieces, and what your wardrobe is missing.
- **Attributes you can edit**: ~150 garment types, colors (named from Lab color measurements), pattern, material, style, sleeve length, warmth, season, brand, price.
- **English and Traditional Chinese** UI (Settings → Language), light and dark themes.
- **A boutique look**: ink black and gold, a Bodoni wordmark, light Jost and Noto Sans TC type with wide tracking. Fonts are self-hosted, so it looks the same offline. Prefer the original clean white look? Settings → Style → Classic.
- **PWA**: add it to your phone's home screen; the closet stays browsable offline.

<p align="center"><img src="docs/images/demo.gif" width="300" alt="Closet, outfit ideas, sharing, try-on, packing list, closet check-up and family settings"></p>

![Closet, outfit suggestions and try-on screens](docs/images/screens.jpg)

## Requirements

| | Minimum | What you get |
|---|---|---|
| Wardrobe only | Any PC with Node.js 22.9+ (Windows, macOS, Linux) | Detection, cut-out, attributes, outfits. ~3.5 GB of models; about 3–6 s per photo on a GPU, slower on CPU |
| + Product shots and try-on | NVIDIA GPU with 12 GB VRAM, ~25 GB free disk | FLUX.2 [klein] 4B in fp8 with CPU offload. Tested on an RTX 4070 Ti (12 GB) |

GPU acceleration for recognition uses DirectML on Windows (NVIDIA, AMD or Intel). On macOS and Linux it runs on the CPU. The FLUX worker runs on CUDA (Windows / Linux), and also picks AMD GPUs through ROCm on Linux and Apple Silicon through MPS (24 GB+ unified memory; falls back to fp16 on macOS versions without bf16). **The ROCm and MPS paths are untested on real hardware**; run `npm run flux:check` after installing: it loads the model, renders a small test image and prints the device, precision and speed, with hints if it fails. Please open an issue with its output. Force a device with `FLATTEN_DEVICE=cuda|mps|cpu` and a precision with `FLATTEN_DTYPE=bf16|fp16|fp32`.

## Quick start

Windows:

```powershell
git clone https://github.com/mintguesss/cabine.git
cd cabine
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
npm start
```

Linux / macOS:

```bash
git clone https://github.com/mintguesss/cabine.git
cd cabine
bash scripts/setup.sh
npm start
```

Docker (recognition on the CPU only, no product shots or try-on). A prebuilt image for amd64 and arm64 is published as `ghcr.io/mintguesss/cabine`:

```bash
git clone https://github.com/mintguesss/cabine.git
cd cabine
APP_PASSWORD=pick-one docker compose up -d
```

or without cloning:

```bash
docker run -d -p 3187:3187 -e APP_PASSWORD=pick-one -v ./data:/app/data -v ./models:/app/models ghcr.io/mintguesss/cabine
```

Inside a container every connection looks like it comes from the local network, so **set `APP_PASSWORD`** if the port is reachable by anyone else. Closet data and models live in `./data` and `./models`.

Open http://localhost:3187. The setup script installs npm packages, writes `.env` for your GPU, and asks whether to install the optional FLUX model (pass `-Flux` / `--flux` or `-NoFlux` / `--no-flux` to skip the question). The first start downloads the recognition models from Hugging Face into `models/`; after that it works offline.

## How it works

| Step | Model (license) | What it does |
|---|---|---|
| Find items | Florence-2 base (MIT) | Boxes every garment, shoe and bag in the photo |
| Classify | Marqo FashionSigLIP (Apache-2.0) | Garment type, pattern, material, style, sleeve length, color |
| Worn clothes | SegFormer clothes (MIT) | Separates top / pants / skin so cut-outs don't include arms |
| Cut out | BiRefNet lite (MIT) | Fine edges |
| Isolate one piece | SAM 2.1 small (Apache-2.0) | Removes the bedsheet, chair or neighbouring garment; splits piles by sampling 100 points over the photo |
| Product shots, try-on | FLUX.2 [klein] 4B (Apache-2.0) | Optional, see below |

Recognition runs in Node.js with [transformers.js](https://github.com/huggingface/transformers.js) (ONNX Runtime). FLUX runs in a small Python worker (`flatten/server.py`) that listens on 127.0.0.1 only and starts on demand. It also does white balance (so indoor yellow light doesn't shift colors) and straightens pants and dresses.

Detection on the bundled test sets:

| Test set | Photos | Recall | Precision |
|---|---|---|---|
| `testdata/web` | 39 outfit and flat-lay photos | 94.8% | 96.3% |
| `testdata/real` | 42 real-life shots: on a bed, rug, hanger, chair, mannequin, mirror selfies | 93.5% | 94.4% |

Known weak spots: garments with only a corner in frame, knits the same color as the background, neatly folded stacks (only the top one is found), and black clothes crammed together.

### Product shots and try-on

**Product shots** send the cut-out to FLUX.2 [klein] with a per-category prompt ("front view, laid flat, catalog photo"). The model *redraws* the garment, so prints, text and fabric texture can change. That's why the cut-out and original are always kept, and you can regenerate.

**Try-on** uses FLUX.2 [klein] multi-reference editing: image 1 is your photo, images 2+ are the outfit's garments (product shot if available, otherwise the cut-out), ordered from inner to outer layer, with the prompt "the same person, now wearing…".

- ~10 s per image at 864×1200 on an RTX 4070 Ti. A new combination of garment types costs one extra prompt encoding (~5 s, then cached in `flatten/cache/`). The same photo with the same outfit is cached and shows instantly.
- It shows whether an outfit *looks* good together, **not whether it fits**: the model knows nothing about sizes. Pockets or lettering are sometimes changed.
- Best with a front-facing, full-body, well-lit photo in fitted clothes. Your photo and the results live only in `data/images/` and are deleted together.
- **Underwear is excluded from try-on** so the feature can't be used to put someone's photo in underwear.

To keep memory low, the 8 GB text encoder is loaded only to encode new prompts, and the transformer is stored in fp8 (`FLATTEN_FP8=off` for bf16 on 16 GB+ cards).

## Configuration (`.env`)

| Variable | Default | |
|---|---|---|
| `APP_PASSWORD` | — | Login password. **Without it only direct connections from localhost, your LAN and Tailscale are allowed**; anything through a tunnel/proxy or from a public address is refused |
| `PORT` | `3187` | |
| `ML_DEVICE` | `cpu` | `dml` = run recognition on the GPU (Windows DirectML) |
| `DML_DEVICE_ID` | `1` | Which GPU. Laptops with integrated graphics usually need `1` for the discrete GPU; a desktop with one card uses `0` |
| `ML_DEVICE_<MODEL>` | — | Per-model override, e.g. `ML_DEVICE_SAM2=cpu` (FLORENCE, SIGLIP, BIREFNET, PARSER, SAM2) |
| `ML_DTYPE_<MODEL>` | fp16 on GPU | BiRefNet, SegFormer and SAM2 run in fp16 on the GPU (BiRefNet is ~30× faster than fp32 on DirectML, same masks); set e.g. `ML_DTYPE_SAM2=fp32` to switch back. Florence stays fp32 (fp16 cost accuracy) |
| `SAM2` | on | `off` saves ~200 MB VRAM; cut-outs occasionally include neighbouring things |
| `LOCAL_ENGINE` | on | `off` = don't load local recognition models (cloud servers using Claude only) |
| `ANTHROPIC_API_KEY` | — | Enables the optional Claude engine |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | |
| `CLAUDE_BUDGET_USD` | unlimited | Hard spending cap; usage is logged in `data/claude-usage.json` |
| `DATA_DIR` | `data/` | Where the closet and images are stored |
| `FLATTEN` | on | `off` = disable product shots and try-on even if installed |
| `FLATTEN_SIZE` / `FLATTEN_STEPS` | `768` / `4` | Product shot size and steps |
| `TRYON_AREA` | `1048576` | Try-on output pixel count (~1 MP); smaller is faster |
| `FLATTEN_FP8` | on | `off` = bf16 weights (~7.75 GB; only for 16 GB+ cards) |
| `FLATTEN_OFFLOAD` | `auto` | `auto` keeps FLUX resident on 16 GB+ cards (~1.5 s faster per image) and offloads to CPU on smaller ones; `on` / `off` to force |
| `FLATTEN_DEVICE` | `auto` | `cuda` (NVIDIA, or AMD with ROCm PyTorch), `mps` (Apple Silicon) or `cpu` (very slow, testing only) |
| `FLATTEN_DTYPE` | `auto` | `bf16`, `fp16` or `fp32` (auto: bf16 on GPUs, fp16 on Macs without bf16, fp32 on CPU) |
| `VAPID_SUBJECT` | `mailto:cabine@users.noreply.github.com` | Contact sent to browser push services with notifications. The push keys are generated on first use in `data/.vapid.json` |

## Using it from your phone

Cabine is a PWA served from your PC. On the same Wi-Fi, open `http://<your-pc-ip>:3187`. Away from home, any private network works; two easy options:

- **Tailscale**: install it on the PC and the phone, then open `http://<pc-tailscale-ip>:3187`. Tailscale addresses count as private, so no password is needed (set `APP_PASSWORD` anyway if others share your tailnet).
- **Cloudflare Tunnel**: set `APP_PASSWORD` first, then `cloudflared tunnel --url http://localhost:3187` for a quick public URL. See the [Chinese README](README.zh-TW.md#手機出門也能用cloudflare-tunnel) for a permanent named tunnel.

Then use *Add to Home Screen* in Safari or Chrome.

**Daily notifications** need HTTPS (browsers only allow push on secure pages; `localhost` is the exception). Tailscale can give you HTTPS with `tailscale serve`, and Cloudflare Tunnel is HTTPS already. On iPhone, push only works after adding Cabine to the Home Screen (iOS 16.4+). Turn it on in Settings → Daily outfit notification and pick a time.

## Optional: Claude engine

Prefer more detailed descriptions, or want to host on a machine without a GPU? Set `ANTHROPIC_API_KEY` and switch the engine in Settings. One call per photo finds items and writes attributes (cut-out and color still run locally). In a test of 11 photos it cost US$0.0011–0.0022 per photo and fixed all 6 cases the local engine got wrong. Set `CLAUDE_BUDGET_USD` to cap spending. For a GPU-less server, also set `LOCAL_ENGINE=off`; BiRefNet (~200 MB) still runs on the CPU for cut-outs.

## Privacy

- Photos are processed on your machine. Nothing is uploaded unless you turn on the Claude engine, and then only the photo being analyzed.
- Shop links: the server fetches the public page to find the product image, and refuses private and LAN addresses.
- Weather: only your rounded coordinates go to Open-Meteo, and only when you tap *Locate* or plan a trip.
- Calendar: the server downloads your iCal link and reads only today's event titles to pick an occasion. The link is stored in `data/`.
- Notifications are sent through your browser's push service (Apple, Google or Mozilla), end-to-end encrypted with Web Push.

## Development

```powershell
npm test              # outfit rules, packing, translations, calendar (no models needed, under a second)
npm run eval          # detection accuracy on testdata/web ($env:EVAL_SET="real" for the real-life set)
npm run eval:cutout   # cut-out contact sheets in testdata/eval-out/
```

- `scripts/fetch-commons.mjs` downloads test photos from Wikimedia Commons and records their licenses.
- `scripts/try-*.mjs` are experiments (SAM2, local VLMs via Ollama, pile splitting, Claude). Notes on what didn't work are in the Chinese README.
- Front end: vanilla JS modules in `public/js/`, no build step. Icons come from Lucide via `scripts/make-sprite.mjs`; the app icon is drawn from the Bodoni Moda glyph by `scripts/make-icons.mjs`. Fonts (Jost, Bodoni Moda, Noto Sans TC, all SIL OFL) are served from `node_modules/@fontsource`.
- Translations: the Chinese text in the code is the key; `public/js/i18n/en.js` maps it to English (UI sentences, plus a term list so garment names like 炭灰千鳥格西裝外套 become "Charcoal houndstooth blazer"). The server uses the same file for its messages.
- CI (GitHub Actions) runs the tests, a syntax check, a server smoke test and the Docker build.
- Pushing to `main` redeploys the online demo (`npm run build:demo` builds the same static site into `dist-demo/`); pushing a `v*` tag publishes the Docker image to GHCR.

## Contributing

Issues and PRs are welcome. Especially useful:

- **More languages**: copy `public/js/i18n/en.js` and translate it. Wiring it in means adding it to `LANGS` in `public/js/i18n.js` and to `lib/i18n.js` (both only know English for now)
- Test photos with clear licenses (CC0 / CC BY) of situations the detector gets wrong
- Trying the FLUX worker on an AMD (ROCm) GPU or an Apple Silicon Mac and reporting what happens

## License

[MIT](LICENSE). Bundled models are downloaded from Hugging Face under their own licenses (all permit commercial use; see the table above). Demo photo credits: [docs/CREDITS.md](docs/CREDITS.md).
