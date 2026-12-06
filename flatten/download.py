"""下載 FLUX.2 [klein] 4B（Apache-2.0，約 16GB）到 models/flux2-klein-4b。只抓 diffusers 需要的子資料夾。"""
import os

from huggingface_hub import snapshot_download

HERE = os.path.dirname(os.path.abspath(__file__))
dest = os.path.join(HERE, "..", "models", "flux2-klein-4b")
snapshot_download(
    "black-forest-labs/FLUX.2-klein-4B",
    local_dir=dest,
    allow_patterns=["model_index.json", "scheduler/*", "tokenizer/*", "text_encoder/*", "transformer/*", "vae/*", "LICENSE*", "README.md"],
)
print("done", dest)
