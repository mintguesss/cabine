#!/usr/bin/env bash
# Cabine setup for Linux / macOS.
#   bash scripts/setup.sh           # asks before the 16GB AI model (NVIDIA / AMD ROCm / Apple Silicon)
#   bash scripts/setup.sh --flux    # also install AI clean-up + try-on
#   bash scripts/setup.sh --no-flux # wardrobe only
# Recognition runs on the CPU here (GPU acceleration for it is Windows DirectML only).
set -euo pipefail
cd "$(dirname "$0")/.."
FLUX=""; [[ "${1:-}" == "--flux" ]] && FLUX=1; [[ "${1:-}" == "--no-flux" ]] && FLUX=0
step() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }

step 'Checking Node.js'
command -v node >/dev/null || { echo 'Node.js 22.9+ is required (https://nodejs.org)'; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a==22&&b>=9)?0:1)' \
  || { echo "Node.js 22.9+ is required (found $(node -v))"; exit 1; }

step 'Installing npm packages'
npm install --no-audit --no-fund

step 'Writing .env'
if [[ -f .env ]]; then echo '    .env already exists, leaving it alone'
else sed -e 's/^ML_DEVICE=dml/# ML_DEVICE=dml/' -e 's/^DML_DEVICE_ID=1/# DML_DEVICE_ID=1/' .env.example > .env; fi

# Which PyTorch build: NVIDIA (CUDA), AMD (ROCm, Linux only) or Apple Silicon (MPS, the default macOS wheel)
VRAM=0; TORCH_INDEX=""; GPU=""
if command -v nvidia-smi >/dev/null; then
  VRAM=$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | head -1 | tr -d ' '); GPU="NVIDIA"
  TORCH_INDEX="https://download.pytorch.org/whl/cu128"
elif command -v rocminfo >/dev/null; then
  GPU="AMD (ROCm)"; VRAM=16000; TORCH_INDEX="https://download.pytorch.org/whl/rocm7.2"
elif [[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]]; then
  MEM=$(( $(sysctl -n hw.memsize) / 1024 / 1024 )); GPU="Apple Silicon"
  (( MEM >= 24000 )) && VRAM=16000
fi
if [[ -z "$FLUX" ]]; then
  if (( VRAM >= 11000 )); then
    read -r -p "Install AI clean-up + virtual try-on on $GPU (~16GB download)? [y/N] " a; [[ "$a" =~ ^[yY] ]] && FLUX=1 || FLUX=0
  else echo '    Skipping AI clean-up / try-on: they need an NVIDIA GPU with 12GB+ VRAM, an AMD GPU with ROCm, or a Mac with 24GB+ memory'; FLUX=0; fi
fi

if [[ "$FLUX" == 1 ]]; then
  PY=$(command -v python3.11 || command -v python3) || { echo 'Python 3.11 is required'; exit 1; }
  step "Creating Python environment with $PY (flatten/.venv)"
  [[ -x flatten/.venv/bin/python ]] || "$PY" -m venv flatten/.venv
  flatten/.venv/bin/python -m pip install --upgrade pip
  step "Installing PyTorch for ${GPU:-CPU}"
  if [[ -n "$TORCH_INDEX" ]]; then flatten/.venv/bin/python -m pip install torch==2.11.0 --index-url "$TORCH_INDEX"
  else flatten/.venv/bin/python -m pip install torch==2.11.0; fi
  step 'Installing diffusers / transformers'
  flatten/.venv/bin/python -m pip install -r flatten/requirements.txt
  step 'Downloading FLUX.2 [klein] 4B (Apache-2.0, ~16GB)'
  flatten/.venv/bin/python flatten/download.py
  step 'Checking AI clean-up on this machine (loads the model and renders a small test image)'
  PYTHONIOENCODING=utf-8 flatten/.venv/bin/python flatten/server.py --selftest || echo '    The check failed. Everything else still works; please open an issue with the output above.'
fi

step 'All set'
echo '    npm start, then open http://localhost:3187 (first start downloads ~3.5GB of recognition models)'
