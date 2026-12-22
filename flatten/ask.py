"""用試穿模型附的文字模型（Qwen3）聽懂使用者的一句話。

stdin：{"system": 指示, "text": 使用者的話}；stdout 最後一行：{"answer": …} 或 {"error": …}
獨立的小程式、答完就結束：和試穿模型放在同一個程式裡，把它搬上顯示卡時會整個當掉（access violation）。
"""
import json
import os
import sys

from memory import commit_free

# 只用本機的模型：不要自動上網抓加速元件（transformers 預設會抓，缺套件時還會整個失敗）
os.environ["USE_HUB_KERNELS"] = "NO"
os.environ["HF_HUB_OFFLINE"] = "1"
sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NEED_COMMIT = 14e9  # 實際約用 10GB，多留一點給其他程式
MODEL_DIR = os.environ.get("FLATTEN_MODEL_DIR") or os.path.join(ROOT, "models", "flux2-klein-4b")


def main():
    req = json.loads(sys.stdin.read())
    free = commit_free()
    if free is not None and free < NEED_COMMIT:
        return {"error": f"記憶體不夠（剩 {free / 1e9:.0f}GB）"}
    import torch
    from transformers import AutoTokenizer, Qwen3ForCausalLM

    dev = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else None
    if dev is None:
        return {"error": "沒有可用的顯示卡"}  # CPU 上一句話要好幾分鐘，不如直接用按鈕
    if dev == "cuda" and torch.cuda.mem_get_info()[0] < 8.8e9:
        return {"error": "顯示記憶體不夠"}
    tok = AutoTokenizer.from_pretrained(os.path.join(MODEL_DIR, "tokenizer"))
    te = Qwen3ForCausalLM.from_pretrained(os.path.join(MODEL_DIR, "text_encoder"),
                                          dtype=torch.float16 if dev == "mps" else torch.bfloat16, device_map=dev).eval()
    chat = [{"role": "system", "content": str(req.get("system", ""))[:3000]}, {"role": "user", "content": str(req.get("text", ""))[:400]}]
    prompt = tok.apply_chat_template(chat, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    ids = tok(prompt, return_tensors="pt").to(dev)
    with torch.no_grad():
        out = te.generate(**ids, max_new_tokens=160, do_sample=False)
    return {"answer": tok.decode(out[0][ids.input_ids.shape[1]:], skip_special_tokens=True)}


if __name__ == "__main__":
    try:
        result = main()
    except Exception as e:  # noqa: BLE001
        result = {"error": repr(e)[:300]}
    print(json.dumps(result, ensure_ascii=False), flush=True)
