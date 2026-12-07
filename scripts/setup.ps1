# Cabine one-step setup for Windows.
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1            # asks before the 16GB AI model
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Flux      # also install AI clean-up + try-on
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -NoFlux    # wardrobe only
param([switch]$Flux, [switch]$NoFlux)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Done($msg) { Write-Host "    $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "    $msg" -ForegroundColor Yellow }
function Invoke-Checked { param([string]$exe, [string[]]$argv)
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe $($argv -join ' ') failed (exit $LASTEXITCODE)" }
}

# ---------- Node ----------
Step 'Checking Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js 22.9+ is required: winget install OpenJS.NodeJS.LTS  (then open a new terminal)' }
$ver = [version]((node -v).TrimStart('v'))
if ($ver -lt [version]'22.9.0') { throw "Node.js 22.9+ is required (found $ver)" }
Done "Node $ver"

Step 'Installing npm packages'
Invoke-Checked 'npm' @('install', '--no-audit', '--no-fund')

# ---------- .env ----------
Step 'Writing .env'
if (Test-Path .env) {
  Done '.env already exists, leaving it alone'
} else {
  $envText = Get-Content .env.example -Raw -Encoding UTF8
  $gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic Display|Remote|Virtual|Parsec' })
  if ($gpus.Count -eq 0) {
    $envText = $envText -replace '(?m)^ML_DEVICE=dml', '# ML_DEVICE=dml' -replace '(?m)^DML_DEVICE_ID=1', '# DML_DEVICE_ID=1'
    Warn 'No GPU found: recognition will run on the CPU (slower, still works)'
  } elseif ($gpus.Count -eq 1) {
    $envText = $envText -replace '(?m)^DML_DEVICE_ID=1', 'DML_DEVICE_ID=0'
    Done "GPU: $($gpus[0].Name) (DirectML device 0)"
  } else {
    Done "GPUs: $(($gpus | ForEach-Object Name) -join ', ') (using DirectML device 1; change DML_DEVICE_ID in .env if it picks the wrong one)"
  }
  [IO.File]::WriteAllText((Join-Path $root '.env'), $envText, (New-Object Text.UTF8Encoding $false))
}

# ---------- Optional: FLUX.2 [klein] 4B for AI clean-up and virtual try-on ----------
$vram = 0
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) { $vram = [int](((& nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits) | Select-Object -First 1).Trim()) }

if (-not $NoFlux -and -not $Flux) {
  if ($vram -ge 11000) {
    Write-Host "`nAI clean-up (product shots) and virtual try-on need ~16GB of model downloads and ~25GB of disk." -ForegroundColor White
    $ans = Read-Host 'Install them now? [y/N]'
    $Flux = $ans -match '^[yY]'
  } else {
    Warn 'Skipping AI clean-up / try-on: they need an NVIDIA GPU with 12GB+ VRAM'
  }
}

if ($Flux) {
  if ($vram -lt 11000) { Warn "NVIDIA GPU with 12GB+ not detected (found ${vram}MB); installing anyway" }
  Step 'Creating Python 3.11 environment (flatten\.venv)'
  $py = Get-Command py -ErrorAction SilentlyContinue
  if (-not $py) { throw 'Python 3.11 is required: winget install Python.Python.3.11  (then open a new terminal)' }
  if (-not (Test-Path flatten\.venv\Scripts\python.exe)) { Invoke-Checked 'py' @('-3.11', '-m', 'venv', 'flatten\.venv') }
  $vpy = Join-Path $root 'flatten\.venv\Scripts\python.exe'
  Invoke-Checked $vpy @('-m', 'pip', 'install', '--upgrade', 'pip')

  Step 'Installing PyTorch (CUDA 12.8, ~3GB)'
  Invoke-Checked $vpy @('-m', 'pip', 'install', 'torch==2.11.0', '--index-url', 'https://download.pytorch.org/whl/cu128')

  Step 'Installing diffusers / transformers'
  Invoke-Checked $vpy @('-m', 'pip', 'install', '-r', 'flatten\requirements.txt')

  Step 'Downloading FLUX.2 [klein] 4B (Apache-2.0, ~16GB) to models\flux2-klein-4b'
  Invoke-Checked $vpy @('flatten\download.py')

  Step 'Checking AI clean-up on this machine (loads the model and renders a small test image)'
  $env:PYTHONIOENCODING = 'utf-8'
  & $vpy 'flatten\server.py' '--selftest'
  if ($LASTEXITCODE -ne 0) { Write-Host '    The check failed. Everything else still works; please open an issue with the output above.' -ForegroundColor Yellow }
}

Step 'All set'
Done 'Start the server:  npm start'
Done 'Then open http://localhost:3187  (first start downloads ~3.5GB of recognition models)'
if (-not $Flux) { Done 'To add AI clean-up and try-on later:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Flux' }
