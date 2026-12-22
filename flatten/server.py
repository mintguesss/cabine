"""
衣物「整理成商品圖」與「虛擬試穿」的本機工作程式（FLUX.2 [klein] 4B，Apache-2.0）。

把去背後、皺皺歪歪的衣物照片重畫成正面、攤平、對稱的商品圖。
只聽 127.0.0.1，由 Node 伺服器（lib/flatten.js）啟動與呼叫：

  POST /flatten   body = PNG/JPEG 位元組，標頭 X-Category（種類 key，見 CATEGORY_PROMPT）、X-Seed（選用）、
                  X-Noun（選用，品項英文名，例如 blazer）、X-Plain（選用，1 = 素色）、X-Texture（選用，ribbed knit 等）
                  回傳 PNG
  POST /warm      先把模型和文字編碼器載進記憶體（使用者打開穿搭頁時呼叫，第一次試穿就不用等）
  POST /encode    JSON {"tryon": [["top", "pants"], ...]}：先算好這幾種試穿組合的提示向量
  POST /tryon     body = JSON {"person": base64 JPEG, "garments": [{"image": base64 PNG, "kind": 種類 key}], "seed": 0}
                  虛擬試穿：照片裡的人換穿這幾件衣服，回傳 PNG（同一個模型的多參考圖編輯）
  GET  /health    {"ok": true, "loaded": bool}

模型第一次用到才載入（約 16GB，存在 models/flux2-klein-4b）。
"""
import base64
import hashlib
import io
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from memory import commit_free

# Apple MPS 還不支援的少數運算自動改用 CPU 算（不然直接報錯）
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import torch
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("FLATTEN_MODEL_DIR", os.path.join(HERE, "..", "models", "flux2-klein-4b"))
PORT = int(os.environ.get("FLATTEN_PORT", "3190"))
SIZE = int(os.environ.get("FLATTEN_SIZE", "768"))
STEPS = int(os.environ.get("FLATTEN_STEPS", "4"))
# 運算裝置：NVIDIA（CUDA）、AMD（Linux 的 ROCm 版 PyTorch 也走 torch.cuda）、Apple Silicon（MPS）
# FLATTEN_DEVICE=cuda / mps / cpu 可以強制指定（cpu 非常慢，只適合測試）
def pick_device() -> str:
    want = os.environ.get("FLATTEN_DEVICE", "auto")
    if want != "auto":
        return want
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


DEVICE = pick_device()


def pick_dtype():
    """bf16 最省記憶體；舊版 macOS 的 MPS 不支援 bf16 就退回 fp16，CPU 用 fp32（bf16 在很多 CPU 上極慢）。
    FLATTEN_DTYPE=bf16 / fp16 / fp32 可以強制指定。"""
    want = os.environ.get("FLATTEN_DTYPE", "auto")
    table = {"bf16": torch.bfloat16, "fp16": torch.float16, "fp32": torch.float32}
    if want in table:
        return table[want]
    if DEVICE == "cpu":
        return torch.float32
    if DEVICE == "mps":
        try:
            (torch.ones(2, dtype=torch.bfloat16, device="mps") * 2).cpu()
            return torch.bfloat16
        except Exception:  # noqa: BLE001
            return torch.float16
    return torch.bfloat16


DTYPE = pick_dtype()
# 權重用 fp8 存、bf16 算：轉換器從 7.75GB 降到約 3.9GB，和辨識模型共用 12GB 顯示卡才不會塞爆
# Apple MPS 不支援 fp8，一律用 bf16（統一記憶體通常也夠大）
FP8 = os.environ.get("FLATTEN_FP8", "on") != "off" and DEVICE == "cuda"


def empty_cache():
    if DEVICE == "cuda":
        torch.cuda.empty_cache()
    elif DEVICE == "mps":
        torch.mps.empty_cache()
# 模型常駐顯示卡（生成每張快約 1.5 秒）或每次從 CPU 搬上去（省記憶體）。
# auto：顯示卡 16GB 以上才常駐。12GB 卡實測常駐會把顯示記憶體吃滿，辨識變慢一倍、試穿的文字編碼被擠到 CPU（一次 60 秒），反而更慢。
# on = 一律 CPU 卸載；off = 一律常駐
OFFLOAD = os.environ.get("FLATTEN_OFFLOAD", "auto")


def want_offload() -> bool:
    if DEVICE != "cuda":
        return False  # MPS 是統一記憶體，搬來搬去沒有好處
    if OFFLOAD == "on":
        return True
    if OFFLOAD == "off":
        return False
    # 沒有 fp8 時轉換器要 7.75GB
    need = 15.5e9 if FP8 else 23e9
    return torch.cuda.get_device_properties(0).total_memory < need

# 種類 → 提示裡的描述與擺法（Node 依類別和品項挑一個 key，見 lib/flatten.js 的 kindOf）
CATEGORY_PROMPT = {
    "top": "top, laid flat with sleeves spread symmetrically to the sides",
    # 無袖（或袖子綁在前面）：照原本的輪廓，不要補袖子；垂在前面的綁帶、布片留在原位
    # 袖子綁在前面的長袖上衣（人台展示常這樣擺）：把袖子解開、往兩邊攤，前面不再垂著兩條
    "top_tied_sleeves": "top, laid flat, front view. In the photo its two long sleeves are wrapped around the body and tied together across the front, hanging down over it; show the sleeves untied instead, attached at the shoulders and spread symmetrically out to the left and right, each ending in the same lace-up ribbon cuff, so nothing hangs down the front of the body. The neckline band, shoulder straps and the ribbons on the chest stay the same",
    "top_sleeveless":"top, laid flat, front view, with exactly the silhouette shown and no sleeves added. Every shoulder strap, ribbon, bow, lace-up tie and hanging front panel stays exactly where it is, same color and shape",
    "outer": "jacket, laid flat, front view, sleeves spread symmetrically to the sides",
    "dress": "dress, laid flat and straight, full length visible",
    "bottom": "bottoms, laid flat and straight, waistband at the top",
    "pants": "pair of pants, laid flat and straight, both legs fully visible, waistband at the top",
    "shorts": "pair of shorts, laid flat, waistband at the top",
    "skirt": "skirt, laid flat and spread evenly, waistband at the top",
    "shoes": "pair of shoes, side by side, three-quarter front view",
    "bag": "bag, standing upright, front view",
    "underwear": "piece of underwear, laid flat and symmetrical, front view",
    "bra": "bra, laid flat, front view, both cups and straps neatly arranged symmetrically",
    "briefs": "pair of underwear briefs, laid flat, front view",
    "thermal": "thermal base layer top, laid flat with sleeves spread symmetrically",
    "pajamas": "pajamas, laid flat and neatly arranged, front view",
    "accessory": "accessory, neatly arranged, front view",
    "hat": "hat, three-quarter front view",
    "scarf": "scarf, neatly folded and laid flat",
    "socks": "pair of socks, laid flat side by side",
    "belt": "belt, neatly coiled, top view",
    "eyewear": "pair of glasses, front view, temples open",
    "gloves": "pair of gloves, laid flat side by side",
    "tie": "necktie, laid flat and straight",
    "jewelry": "piece of jewelry, neatly arranged, top view",
}

PROMPT = (
    "Turn this into a clean e-commerce product photo of the same {noun}, {layout}. "
    "Freshly steamed and pressed: the fabric lies smooth and flat with only soft natural shading, "
    "no diagonal creases or fold lines across the body or legs, "
    "never crumpled, creased, puckered or stiff like cardboard. Perfectly centered, front view, "
    "on a plain light gray background with soft even studio lighting and a subtle shadow. "
    "Keep exactly the same type of garment, cut, collar, length, colors, fabric, texture, print, text, logo, buttons and all details. "
    "Every print, logo and lettering stays in the same place and size, crisp, flat and legible, never wrinkled or warped. "
    "{plain}"
    "Remove any price tags, hang tags, stickers and paper labels attached to it. "
    "No person, no hanger, no mannequin, no other objects."
)
# 鞋子、包包這類「物件」：衣服用的那套（熨平、平放、沒有皺摺）會把鞋子畫成扁扁的普通款，
# 素色那句「不要文字」還會把鞋上的 logo 拿掉。改講要照原樣保留外型和每個細節
GOODS = {"shoes", "bag", "hat", "belt", "eyewear", "jewelry", "accessory"}
PROMPT_GOODS = (
    "Turn this into a clean e-commerce product photo of the same {noun}, {layout}. "
    "Make it look clean and new, but keep exactly the same design: the same shape, proportions and thickness, "
    "the same panels, seams, stitching, materials, colors, color accents, logos, lettering, hardware and all small details, "
    "each in the same place and size. Show the complete item even where the photo cuts it off, matching the visible parts. "
    "Perfectly centered on a plain light gray background with soft even studio lighting and a subtle shadow. "
    "Remove any price tags, hang tags, stickers and paper labels attached to it. "
    "No person, no other objects."
)
# 素色衣物：模型偶爾會自己加上印花，明講不要
# （試過「有小 logo 就保留」的寫法：提到 logo 反而讓模型在素色衣服上自己畫一個，所以不提）
PLAIN = "It is a plain solid-color piece: keep it plain, with no added print, pattern, graphic or lettering. "
# 布料紋理（羅紋、針織、刷毛…）：模型常把它畫成平滑的布，明講要保留
TEXTURE = "Keep the {texture} fabric texture clearly visible across the whole garment, with the same stitch direction and scale. "

_pipe = None
_lock = threading.Lock()
_te_lock = threading.Lock()
CACHE_DIR = os.path.join(HERE, "cache")
DEFAULT_WHAT = "garment, laid flat and symmetrical, front view"


def log(*a):
    print("[flatten]", *a, flush=True)


def prompt_for(category: str, noun: str = "", plain: bool = False, texture: str = "") -> str:
    """類別決定擺法；顏色＋品項名（white thermal top、blazer…）讓模型不會畫錯種類、把白色畫成米白。"""
    default_noun, layout = CATEGORY_PROMPT.get(category, DEFAULT_WHAT).split(", ", 1)
    noun = re.sub(r"[^a-z0-9 \-]", "", noun.lower()).strip()[:80] or default_noun
    if category in GOODS:
        return PROMPT_GOODS.format(noun=noun, layout=layout)
    texture = re.sub(r"[^a-z ]", "", texture.lower()).strip()[:30]
    extra = (PLAIN if plain else "") + (TEXTURE.format(texture=texture) if texture else "")
    return PROMPT.format(noun=noun, layout=layout, plain=extra)


def get_pipe():
    """載入轉換器和 VAE（不含約 8GB 的文字編碼器：提示向量另外算好存檔，見 encode_cached）。"""
    global _pipe
    if _pipe is not None:
        return _pipe
    from diffusers import Flux2KleinPipeline

    t = time.time()
    pipe = Flux2KleinPipeline.from_pretrained(
        MODEL_DIR, text_encoder=None, tokenizer=None, dtype=DTYPE
    )
    if FP8:
        pipe.transformer.enable_layerwise_casting(
            storage_dtype=torch.float8_e4m3fn, compute_dtype=DTYPE
        )
    if want_offload():
        # 顯示記憶體不夠：用 CPU 卸載，只把正在算的部分放進顯示卡
        pipe.enable_model_cpu_offload()
    else:
        pipe.to(DEVICE)
    pipe.set_progress_bar_config(disable=True)
    _pipe = pipe
    log(f"模型載入完成 {time.time() - t:.1f}s（{DEVICE}，{'CPU 卸載' if want_offload() else '常駐'}）")
    return _pipe


def to_square(img: Image.Image) -> Image.Image:
    """透明背景鋪成淺灰、等比縮放置中到正方形（模型輸入）。"""
    img = img.convert("RGBA")
    bbox = img.getchannel("A").getbbox() or (0, 0, img.width, img.height)
    img = img.crop(bbox)
    side = max(img.width, img.height)
    pad = int(side * 0.12)
    canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (238, 238, 240, 255))
    canvas.alpha_composite(img, ((canvas.width - img.width) // 2, (canvas.height - img.height) // 2))
    return canvas.convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)


def flatten(data: bytes, category: str, seed: int, noun: str = "", plain: bool = False, texture: str = "") -> bytes:
    src = to_square(Image.open(io.BytesIO(data)))
    with _lock:
        pipe = get_pipe()
        emb = encode_cached(prompt_for(category, noun, plain, texture))
        make_room()
        t = time.time()
        out = pipe(
            image=src,
            prompt_embeds=emb.to(DEVICE, DTYPE),
            height=SIZE,
            width=SIZE,
            guidance_scale=1.0,
            num_inference_steps=STEPS,
            generator=torch.Generator("cpu").manual_seed(seed),
        ).images[0]
        log(f"{category} {time.time() - t:.1f}s")
        # 把暫存的顯示記憶體還回去，辨識模型（DirectML）才有空間
        empty_cache()
    buf = io.BytesIO()
    out.save(buf, "PNG")
    return buf.getvalue()


# ---------- 虛擬試穿 ----------
# 種類 → 試穿提示裡的稱呼（key 和 CATEGORY_PROMPT 相同）
TRYON_WORD = {
    "top": "top", "outer": "jacket, worn open as the outer layer", "dress": "dress",
    "bottom": "bottoms", "pants": "pants", "shorts": "shorts", "skirt": "skirt",
    "shoes": "shoes", "bag": "bag, carried naturally", "thermal": "long-sleeve top",
    "pajamas": "pajamas", "accessory": "accessory", "hat": "hat", "scarf": "scarf",
    "socks": "socks", "belt": "belt", "eyewear": "glasses", "gloves": "gloves",
    "tie": "necktie", "jewelry": "jewelry",
    "open_shirt": "shirt, worn open and unbuttoned over the top",
}
# 有英文描述（顏色＋品項，例如 "charcoal gray t-shirt"）時接在描述後面的穿法
TRYON_HOW = {
    "outer": "worn open as the outer layer", "bag": "carried naturally",
    "open_shirt": "worn open and unbuttoned over the top",
}
TRYON_PROMPT = (
    "The same person from image 1, now wearing {items}. "
    "The clothes the person wears in image 1 are completely replaced: no part of the original top, pants or jacket remains visible. "
    "Keep the exact face, hair, skin tone, body shape, pose, expression and background of image 1. "
    "Replace only the clothing, reproducing each garment's colors, fabric, print, text, logo and details exactly, "
    "with a natural fit and realistic folds. Photorealistic photo."
)
LOWER = {"bottom", "pants", "shorts", "skirt", "dress", "pajamas"}
UPPER = {"top", "top_sleeveless", "top_tied_sleeves", "thermal", "outer", "open_shirt"}
TRYON_TOP_ONLY_PROMPT = (
    "The same person from image 1, now wearing {items}. "
    "Only the upper-body clothing is replaced: no part of the original top remains visible. "
    "The skirt or pants, socks and shoes the person wears in image 1 stay exactly the same, "
    "with the same color, fabric and length, and the new top is worn together with them. "
    "Keep the exact face, hair, skin tone, body shape, pose, expression and background of image 1. "
    "Reproduce each garment's colors, fabric, print, text, logo and details exactly, "
    "with a natural fit and realistic folds. Photorealistic photo."
)
# 第二次：已經換好衣服的人，再加上外套（襯衫＋外套一次畫常常融成一件）
TRYON_ADD_PROMPT = (
    "The same person from image 1, now also wearing {items}, put on over the clothes they already wear. "
    "{keep}"
    "The jacket is a separate garment hanging open on top, with its own collar and sleeves; "
    "it does not replace or merge with anything underneath. "
    "{sleeves}"
    "Everything else the person wears in image 1, including the pants or skirt, socks and shoes, stays exactly the same. "
    "Keep the exact face, hair, skin tone, body shape, pose, expression and background of image 1. "
    "Photorealistic photo."
)
# 有外套時：外套袖子常被畫成半透明、透出裡面那件的顏色
TRYON_SLEEVES = (
    "Both jacket sleeves are made entirely of the jacket's own fabric and color from shoulder to cuff "
    "and fully cover the arms; no color of the clothes underneath shows on the sleeves. "
)
# 第二次要留著的衣服（第一次穿上的）：點名才不會被外套取代
TRYON_KEEP = (
    "Underneath, the person still wears {kept} exactly as in image 1, unchanged: "
    "the {first}'s collar and front panels stay clearly visible between the open front edges of the jacket. "
)
TRYON_AREA = int(os.environ.get("TRYON_AREA", str(1024 * 1024)))  # 輸出像素數（越大越清楚也越慢）
GARMENT_SIDE = 640  # 衣服參考圖縮到這個大小就夠，省時間和顯示記憶體
_te = None
_te_last = 0.0  # 上次用文字編碼器的時間
_te_busy = 0    # 正在用的請求數
# 閒置這麼久（秒）就把文字編碼器（約 8GB）從記憶體放掉：算過的提示都存檔了，
# 之後遇到新組合再從硬碟讀（約 6 秒）。0＝一直留著
TE_IDLE = int(os.environ.get("FLATTEN_TE_IDLE", "600"))


def release_te() -> bool:
    """把文字編碼器從記憶體放掉（正在用就不放）"""
    global _te, _te_offloaded
    with _te_lock:
        if _te is None or _te_busy:
            return False
        _te = None
        _te_offloaded = False
    import gc

    gc.collect()
    empty_cache()
    return True


def make_room(need: float = 12e9) -> bool:
    """畫一張圖還要再多約 7GB 記憶體：剩不多時先放掉文字編碼器（約 8GB，下次要用再花幾秒載入），
    不然分頁檔用光，整台電腦的程式都會出錯"""
    free = commit_free()
    if free is None or free >= need or not release_te():
        return False
    log(f"記憶體剩 {free / 1e9:.0f}GB，先放掉文字編碼器")
    return True


def _te_idle_watch():
    while True:
        time.sleep(60)
        if not TE_IDLE or time.time() - _te_last < TE_IDLE:
            continue
        if release_te():
            log("文字編碼器閒置，先從記憶體放掉")


def get_text_encoder():
    """試穿的提示每次組合都不同，第一次遇到才用文字編碼器算（之後存檔）。編碼器留在記憶體裡。"""
    global _te
    with _te_lock:
        return _load_te()


def _load_te():
    global _te, _te_last
    if _te is None:
        from transformers import AutoTokenizer, Qwen3ForCausalLM

        t = time.time()
        tok = AutoTokenizer.from_pretrained(os.path.join(MODEL_DIR, "tokenizer"))
        # MPS 不支援 bf16 時文字編碼器也跟著用 DTYPE（CPU 上維持 bf16：fp32 要 16GB 記憶體）
        te = Qwen3ForCausalLM.from_pretrained(os.path.join(MODEL_DIR, "text_encoder"), dtype=DTYPE if DEVICE == "mps" else torch.bfloat16).eval()
        _te = (te, tok)
        _te_last = time.time()
        log(f"文字編碼器載入 {time.time() - t:.1f}s")
    return _te


_te_offloaded = False


def offload_te(te):
    """文字編碼器掛上 accelerate 的逐層搬移（只做一次）"""
    global _te_offloaded
    if not _te_offloaded:
        from accelerate import cpu_offload

        cpu_offload(te, execution_device=torch.device("cuda"))
        _te_offloaded = True


def encode_cached(prompt: str):
    path = os.path.join(CACHE_DIR, "prompt-" + hashlib.sha1(prompt.encode()).hexdigest()[:16] + ".pt")
    if os.path.exists(path):
        return torch.load(path)
    from diffusers import Flux2KleinPipeline

    global _te_busy, _te_last
    with _te_lock:
        te, tok = _load_te()
        _te_busy += 1
        _te_last = time.time()
    try:
        return _encode(prompt, path, te, tok)
    finally:
        with _te_lock:
            _te_busy -= 1
            _te_last = time.time()


def _encode(prompt, path, te, tok):
    from diffusers import Flux2KleinPipeline

    # NVIDIA 顯示卡：權重留在 CPU，一層一層搬上顯示卡算（約 1.5 秒、只佔 1GB 顯示卡記憶體）。
    #   整個 8GB 搬上去會和用 DirectML 的辨識模型搶記憶體而當掉；整個用 CPU 算要 200 秒
    dev = os.environ.get("FLATTEN_TE_DEVICE") or DEVICE
    if dev == "cuda":
        offload_te(te)
    else:
        te.to(dev)
    try:
        with torch.no_grad():
            emb = Flux2KleinPipeline._get_qwen3_prompt_embeds(text_encoder=te, tokenizer=tok, prompt=prompt, device=torch.device(dev))
    finally:
        if dev != "cuda":
            te.to("cpu")
        empty_cache()
    emb = emb.to("cpu")
    os.makedirs(CACHE_DIR, exist_ok=True)
    torch.save(emb, path)
    return emb


def clean_desc(s) -> str:
    return re.sub(r"[^a-z0-9 -]", "", str(s or "").lower()).strip()[:80]


def tryon_prompt(garments: list, mode: str = "replace", keep: list = None) -> str:
    """garments：[{kind, desc}] 或舊格式的 kind 字串清單。mode=add 是分兩次穿的第二次（加外套）。"""
    gs = [g if isinstance(g, dict) else {"kind": str(g)} for g in garments]
    kinds = [str(g.get("kind", "")) for g in gs]
    # 第二次（加外套）時，kind=keep 的是第一次已經穿上、要留著的衣服（附圖給模型參考）
    kept_refs = [(i, g) for i, g in enumerate(gs) if g.get("kind") == "keep"]

    def word(g):
        k = str(g.get("kind", ""))
        desc = re.sub(r"[^a-z0-9 ,-]", "", str(g.get("desc", "")).lower()).strip()[:220]
        # 有外套時，裡面那件明講是穿在外套底下（不然模型常留著原本的上衣當內搭）
        under = k in ("top", "thermal") and "outer" in kinds
        if desc:
            how = "worn underneath the jacket and visible where the jacket is open" if under else TRYON_HOW.get(k, "")
            return desc + (", " + how if how else "")
        if under:
            return TRYON_WORD.get(k, "top") + ", worn underneath the jacket and visible where the jacket is open"
        return TRYON_WORD.get(k, "garment")
    parts = [f"the {word(g)} from image {i + 2}" for i, g in enumerate(gs) if g.get("kind") != "keep"]
    items = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    if mode != "add":
        # 只換上半身（沒有下身、洋裝）：原本的裙子、褲子要留著，不然模型會整套脫掉，只剩上衣（看起來像連身衣）
        base = TRYON_TOP_ONLY_PROMPT if not any(k in LOWER for k in kinds) and any(k in UPPER for k in kinds) else TRYON_PROMPT
        out = base.format(items=items)
        return out.replace("Keep the exact face", TRYON_SLEEVES + "Keep the exact face", 1) if "outer" in kinds else out
    if kept_refs:
        kept = [clean_desc(g.get("desc")) or "top" for _, g in kept_refs]
        names = [f"the {clean_desc(g.get('desc')) or 'top'} from image {i + 2}" for i, g in kept_refs]
    else:
        kept = [clean_desc(k) for k in (keep or []) if clean_desc(k)][:4]
        names = [f"the {k}" for k in kept]
    keep_txt = ""
    if kept:
        joined = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
        keep_txt = TRYON_KEEP.format(kept=joined, first=re.sub(r" worn open$", "", kept[0]))
    return TRYON_ADD_PROMPT.format(items=items, keep=keep_txt, sleeves=TRYON_SLEEVES)


def warm():
    """背景先載入：模型（約 5 秒）和文字編碼器（約 6 秒，從硬碟讀進記憶體）。"""
    t = time.time()
    with _lock:
        get_pipe()
    free = commit_free()
    if free is not None and free < 20e9:
        log(f"記憶體剩 {free / 1e9:.0f}GB，文字編碼器等用到再載入")
    else:
        get_text_encoder()
    log(f"預先載入完成 {time.time() - t:.1f}s")


def on_white(img: Image.Image) -> Image.Image:
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.getchannel("A"))
        return bg
    return img.convert("RGB")


def tryon(person: bytes, garments: list, seed: int, mode: str = "replace", keep: list = None) -> bytes:
    p = on_white(Image.open(io.BytesIO(person)))
    s = (TRYON_AREA / (p.width * p.height)) ** 0.5
    w, h = max(256, int(p.width * s) // 16 * 16), max(256, int(p.height * s) // 16 * 16)
    refs = [p.resize((w, h), Image.LANCZOS)]
    parts = []
    for i, g in enumerate(garments):
        img = on_white(Image.open(io.BytesIO(base64.b64decode(g["image"]))))
        img.thumbnail((GARMENT_SIDE, GARMENT_SIDE), Image.LANCZOS)
        refs.append(img)
    prompt = tryon_prompt([{"kind": g.get("kind", ""), "desc": g.get("desc", "")} for g in garments], mode, keep)
    with _lock:
        pipe = get_pipe()
        emb = encode_cached(prompt)
        make_room()
        t = time.time()
        out = pipe(
            image=refs,
            prompt_embeds=emb.to(DEVICE, DTYPE),
            height=h,
            width=w,
            guidance_scale=1.0,
            num_inference_steps=STEPS,
            generator=torch.Generator("cpu").manual_seed(seed),
        ).images[0]
        log(f"試穿 {len(garments)} 件 {w}x{h} {time.time() - t:.1f}s")
        empty_cache()
    buf = io.BytesIO()
    out.save(buf, "PNG")
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, json.dumps({"ok": True, "loaded": _pipe is not None, "device": DEVICE,
                                        "dtype": str(DTYPE).replace("torch.", "")}).encode())
        else:
            self._send(404, b"{}")

    def do_POST(self):
        if self.path not in ("/flatten", "/tryon", "/warm", "/encode", "/free"):
            return self._send(404, b"{}")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            data = self.rfile.read(n)
            if self.path == "/free":
                # need：剩不到這麼多（GB）才放；沒給就一定放
                need = json.loads(data or b"{}").get("need")
                return self._send(200, json.dumps({"ok": True, "freed": make_room(float(need) * 1e9) if need else release_te()}).encode())
            if self.path == "/warm":
                warm()
                return self._send(200, b'{"ok":true}')
            if self.path == "/encode":
                req = json.loads(data or b"{}")
                done = 0
                for job in (req.get("tryon") or [])[:8]:
                    # 新格式 {mode, garments:[{kind,desc}]}；舊格式是 kind 字串清單
                    gs, mode, keep = (job.get("garments") or [], job.get("mode", "replace"), job.get("keep")) if isinstance(job, dict) else (job, "replace", None)
                    if gs:
                        # 一次只鎖一套：試穿請求可以排在兩套之間，不用等整批算完
                        with _lock:
                            encode_cached(tryon_prompt(gs[:5], mode, keep))
                        done += 1
                return self._send(200, json.dumps({"ok": True, "encoded": done}).encode())
            if self.path == "/tryon":
                req = json.loads(data)
                if not req.get("garments"):
                    return self._send(400, json.dumps({"error": "沒有衣物"}).encode())
                png = tryon(base64.b64decode(req["person"]), req["garments"][:5], int(req.get("seed", 0)),
                            "add" if req.get("mode") == "add" else "replace", req.get("keep"))
            else:
                png = flatten(data, self.headers.get("X-Category", ""), int(self.headers.get("X-Seed", "0")),
                              self.headers.get("X-Noun", ""), self.headers.get("X-Plain") == "1",
                              self.headers.get("X-Texture", ""))
            self._send(200, png, "image/png")
        except Exception as e:  # noqa: BLE001
            log("失敗：", repr(e))
            self._send(500, json.dumps({"error": str(e)}).encode())

    def log_message(self, *a):
        pass


def selftest() -> int:
    """安裝後自我檢查：載入模型、生成一張小圖，告訴使用者這台電腦能不能用、大概多快。
    python flatten/server.py --selftest（npm run flux:check）"""
    print(f"PyTorch {torch.__version__}，裝置 {DEVICE}，精度 {str(DTYPE).replace('torch.', '')}", flush=True)
    if DEVICE == "cpu":
        print("警告：沒有可用的顯示卡（CUDA / ROCm / Apple MPS），會跑在 CPU 上，一件可能要好幾分鐘。", flush=True)
    try:
        t = time.time()
        pipe = get_pipe()
        load = time.time() - t
        emb = encode_cached(prompt_for("top", "white t-shirt", True))
        img = Image.new("RGB", (256, 256), (238, 238, 240))
        t = time.time()
        with torch.no_grad():
            pipe(image=[img], prompt_embeds=emb.to(DEVICE, DTYPE), height=256, width=256, guidance_scale=1.0,
                 num_inference_steps=1, generator=torch.Generator("cpu").manual_seed(0))
        gen = time.time() - t
        print(f"OK：模型載入 {load:.1f} 秒，小圖生成 {gen:.1f} 秒（實際一件是 768px、4 步，會比這久幾倍）", flush=True)
        return 0
    except Exception as e:  # noqa: BLE001
        msg = repr(e)
        print("失敗：", msg, flush=True)
        if "out of memory" in msg.lower() or "MPS backend out of memory" in msg:
            print("記憶體不夠：可以試 FLATTEN_OFFLOAD=on（CUDA），或關掉其他程式；Mac 建議 24GB 以上統一記憶體。", flush=True)
        elif DEVICE == "mps":
            print("Apple MPS 上的已知問題：可以試 FLATTEN_DTYPE=fp16 或 fp32 再跑一次，並請到 GitHub 回報這段訊息。", flush=True)
        return 1


if __name__ == "__main__":
    if not os.path.isdir(MODEL_DIR):
        log("找不到模型資料夾：", MODEL_DIR)
        sys.exit(2)
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    if "--preload" in sys.argv:
        get_pipe()
    log(f"listening on 127.0.0.1:{PORT}")
    threading.Thread(target=_te_idle_watch, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
