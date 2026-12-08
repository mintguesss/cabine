<p align="center">
  <img src="public/icons/icon.svg" width="88" height="88" alt="Cabine">
</p>

<h1 align="center">Cabine 衣櫃</h1>

<p align="center">
  <b>在自己電腦上運作的 AI 衣櫃。</b><br>
  拍下衣服，就有乾淨的商品照、每天的穿搭建議和虛擬試穿。<br>
  免費、不外傳、離線也能用。
</p>

<p align="center">
  <a href="https://mintguesss.github.io/cabine/"><b>線上試用</b></a> ·
  <a href="#安裝">安裝</a> ·
  <a href="README.md">English</a>
</p>

<p align="center"><sub>線上試用直接在瀏覽器裡跑：示範照片的辨識、今天穿什麼、收藏穿搭的試穿都能看，不用註冊。</sub></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1c1813?style=flat-square" alt="MIT 授權"></a>
  <img src="https://img.shields.io/badge/node-22.9%2B-1c1813?style=flat-square" alt="Node 22.9+">
  <a href="https://github.com/mintguesss/cabine/pkgs/container/cabine"><img src="https://img.shields.io/badge/docker-ghcr.io-1c1813?style=flat-square" alt="Docker 映像"></a>
  <img src="https://img.shields.io/badge/PWA-可安裝-1c1813?style=flat-square" alt="可安裝的 PWA">
</p>

<br>

<p align="center">
  <img src="docs/images/screens-zh.jpg" width="100%" alt="衣櫃、辨識、今天穿什麼、虛擬試穿">
</p>

<br>

<table>
<tr>
<td width="33%" valign="top"><b>在你的電腦上跑</b><br><sub>辨識、去背、商品照、試穿，全部用開源模型在自己的電腦完成。</sub></td>
<td width="33%" valign="top"><b>免費</b><br><sub>不用帳號、不用訂閱、不用 API 金鑰。想要的話也可以接 Claude。</sub></td>
<td width="33%" valign="top"><b>不外傳</b><br><sub>照片和衣櫃資料都留在自己的電腦。第一次啟動後可以離線使用。</sub></td>
</tr>
</table>

## 能做什麼

### 隨手拍，衣服就進衣櫃

<img src="docs/images/product-shot.jpg" align="right" width="46%" alt="手機拍的掛在衣架上的大衣，整理成乾淨的商品照">

床上、椅背、鏡子自拍、塞滿的行李箱都可以。Cabine 會找出每一件、去背，並寫好品項、顏色、花紋、材質、保暖度和季節。

- 一次選很多張、貼購物網址，或從手機相簿／購物 App「分享 → Cabine」
- 一張照片裡有五件就變成五件衣物，穿在身上的也可以
- **商品照**：每件在背景重新畫成平放、正面的型錄照（約 7 秒）。原照留著，一鍵切回
- 跟衣櫃裡的很像？買之前先提醒你

<br clear="right">

### 每天知道要穿什麼

只用你真的有的衣服，依當地天氣、行事曆和場合搭配，並說明為什麼這樣配。

- 早晚溫差大時，多配一件好穿脫的外套
- 從讚／倒讚和實際穿了什麼學你的喜好
- **一週穿搭**盡量不重複；**旅行打包**依每天天氣排，件數越少越好
- 每天早上推播天氣和今天的穿搭
- 按「**今天穿這套**」記下來，**穿著紀錄**和月曆都看得到

### 出門前先試穿

<img src="docs/images/try-on.jpg" align="right" width="46%" alt="一張全身照，和同一個人穿上炭灰大衣穿搭的樣子">

上傳一張全身照，任何穿搭按「**試穿**」（12 GB 顯示卡約 10–20 秒）。臉、頭髮、姿勢、背景都不變，只換衣服。「挑最像的」會畫三張留最接近的；喜歡的可以存成穿搭封面。

試穿看的是搭起來好不好看，不是合不合身。內衣不試穿。

<br clear="right">

### 照顧整個衣櫃

- **洗衣提醒**：每一類穿幾次要洗都能自訂（預設外套 3 次、其他 1 次）；送洗中的衣服不會被推薦
- **衣櫃健檢**：每次穿著成本、使用率、好幾個月沒穿的衣服、衣櫃還缺什麼
- **想買清單**：買之前先看能跟幾件衣服搭、試穿看看
- **尺寸**：讀購物網站的尺寸表，依你喜歡的鬆緊建議尺寸，猶豫的兩個尺寸可以試穿比較
- **家人共用**：每個人有自己的衣櫃、紀錄和試穿照
- **備份**：整個衣櫃下載成一個檔，每週也會自動備份

繁體中文和英文、淺色和深色，兩種風格：**精品**（墨黑與金）或**經典**（簡潔白）。

## 安裝

| | 需要 | 可以用 |
|---|---|---|
| **衣櫃** | 任何裝了 Node.js 22.9+ 的電腦（Windows、macOS、Linux） | 辨識、去背、穿搭、規劃。模型約 3.5 GB |
| **＋ 商品照、試穿** | 12 GB 顯示記憶體的 NVIDIA 顯示卡、約 25 GB 硬碟 | FLUX.2 [klein] 4B。在 RTX 4070 Ti 上測試 |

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

打開 **<http://localhost:3187>**。安裝腳本會裝好套件、依顯示卡寫好 `.env`，並問要不要裝選用的 FLUX 模型。第一次啟動會從 Hugging Face 下載辨識模型，之後可以離線使用。

<details>
<summary><b>Docker</b>（辨識跑在 CPU，沒有商品照和試穿）</summary>

<br>

```bash
docker run -d -p 3187:3187 -e APP_PASSWORD=自己取 \
  -v ./data:/app/data -v ./models:/app/models ghcr.io/mintguesss/cabine
```

或在 clone 下來的資料夾執行 `APP_PASSWORD=自己取 docker compose up -d`。映像有 amd64 和 arm64。容器裡所有連線看起來都像本機，所以只要別人連得到這個埠，**一定要設 `APP_PASSWORD`**。

</details>

<details>
<summary><b>其他顯示卡</b>（AMD、Apple Silicon）</summary>

<br>

辨識在 Windows 用 DirectML（NVIDIA、AMD、Intel 都可以），macOS 和 Linux 用 CPU。FLUX 用 CUDA；Linux 上的 AMD 顯示卡會試 ROCm，Apple Silicon 會試 MPS（需要 24 GB 以上統一記憶體）。**ROCm 和 MPS 還沒在實機上測過。** 安裝後執行 `npm run flux:check`，它會畫一張小測試圖，印出裝置、精度和速度。可以用 `FLATTEN_DEVICE=cuda|mps|cpu`、`FLATTEN_DTYPE=bf16|fp16|fp32` 指定，也歡迎開 issue 附上輸出。

</details>

## 用手機

Cabine 是從你電腦提供的 PWA。同一個 Wi-Fi 下打開 `http://<電腦的 IP>:3187`，選「加到主畫面」。

出門在外可以用 **Tailscale**（不用密碼，Tailscale 位址算私人網路）或 **Cloudflare Tunnel**（先設 `APP_PASSWORD`）。安裝成 App 和早上的推播需要 HTTPS：`tailscale serve` 可以提供，Cloudflare Tunnel 本來就是 HTTPS。iPhone 要先加到主畫面才收得到推播（iOS 16.4 以上）。

<details>
<summary><b>Cloudflare Tunnel 固定網址</b></summary>

<br>

需要 Cloudflare 帳號（免費方案即可）和一個託管在 Cloudflare 的網域。

```powershell
winget install --id Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:3187     # 先試臨時網址
cloudflared tunnel login
cloudflared tunnel create closet
cloudflared tunnel route dns closet closet.你的網域.com
```

在 `%USERPROFILE%\.cloudflared\config.yml` 寫入（UUID 是 `tunnel create` 印出來的那串）：

```yaml
url: http://localhost:3187
tunnel: <Tunnel-UUID>
credentials-file: C:\Users\你的帳號\.cloudflared\<Tunnel-UUID>.json
```

之後每次執行 `cloudflared tunnel run closet`。要開機自動啟動可以用 `cloudflared service install`。

</details>

## 運作方式

```mermaid
flowchart LR
  A[照片] --> B[Florence-2<br>找出衣物]
  B --> C[FashionSigLIP<br>品項、顏色、材質]
  B --> D[SegFormer + BiRefNet + SAM 2<br>乾淨的去背]
  D --> E[FLUX.2 klein<br>商品照]
  E --> F[穿搭規則<br>天氣、行事曆、喜好]
  E --> G[FLUX.2 klein<br>試穿]
```

辨識用 [transformers.js](https://github.com/huggingface/transformers.js) 在 Node.js 裡跑；FLUX 在一個只聽 127.0.0.1、需要時才啟動的 Python 小程式裡跑。所有模型都允許商用。

內附的測試集裡，39 張穿搭和平拍照找到 **94.8%** 的衣物，42 張生活照（床上、地毯、衣架、椅子、鏡子自拍）找到 **93.5%**。比較弱的是只拍到一角的衣服、和背景同色的針織，以及摺好疊在一起的衣服。

<details>
<summary><b>模型</b></summary>

<br>

| 步驟 | 模型 | 授權 |
|---|---|---|
| 找出衣物 | Florence-2 base | MIT |
| 分類 | Marqo FashionSigLIP | Apache-2.0 |
| 分開穿在身上的衣服和皮膚 | SegFormer clothes | MIT |
| 去背 | BiRefNet lite | MIT |
| 只留一件、拆開一堆衣服 | SAM 2.1 small | Apache-2.0 |
| 商品照、試穿 | FLUX.2 [klein] 4B | Apache-2.0 |

**商品照**把去背圖和依類別寫的提示送給 FLUX.2 [klein]。模型是「重畫」衣服，印花、文字、紋理可能跑掉，所以去背圖和原照一定會留著，也可以重新整理。

**試穿**用多張參考圖編輯：先是你的照片，再由內而外放衣服。RTX 4070 Ti 上 864×1200 約 10 秒，同樣的組合會快取。臉和皮膚從原照貼回，不會被改掉。

為了塞進 12 GB，8 GB 的文字編碼器只在遇到新提示時才載入，transformer 以 fp8 存放（16 GB 以上的顯示卡可設 `FLATTEN_FP8=off` 用 bf16）。

</details>

<details>
<summary><b>設定</b>（<code>.env</code>）</summary>

<br>

| 變數 | 預設 | |
|---|---|---|
| `APP_PASSWORD` | — | 登入密碼。沒設時只允許本機、區網和 Tailscale 直接連線 |
| `PORT` | `3187` | |
| `ML_DEVICE` | `cpu` | `dml` 用顯示卡跑辨識（Windows DirectML） |
| `DML_DEVICE_ID` | `1` | 用哪張顯示卡。筆電通常要 `1`（獨顯）；只有一張卡的桌機用 `0` |
| `ML_DEVICE_<模型>` | — | 個別指定，例如 `ML_DEVICE_SAM2=cpu`（FLORENCE、SIGLIP、BIREFNET、PARSER、SAM2） |
| `ML_DTYPE_<模型>` | 顯示卡上 fp16 | 例如 `ML_DTYPE_SAM2=fp32`。Florence 固定 fp32 |
| `SAM2` | 開 | `off` 省約 200 MB 顯示記憶體 |
| `LOCAL_ENGINE` | 開 | `off` 不載入本機辨識模型（只用 Claude 的伺服器） |
| `ANTHROPIC_API_KEY` | — | 啟用選用的 Claude 引擎 |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | |
| `CLAUDE_BUDGET_USD` | 不限 | 花費上限；用量記在 `data/claude-usage.json` |
| `DATA_DIR` | `data/` | 衣櫃和圖片放哪裡 |
| `FLATTEN` | 開 | `off` 關掉商品照和試穿 |
| `FLATTEN_SIZE` / `FLATTEN_STEPS` | `768` / `4` | 商品照大小和步數 |
| `TRYON_AREA` | `1048576` | 試穿圖的像素數（約 1 MP） |
| `FLATTEN_FP8` | 開 | `off` 用 bf16 權重（16 GB 以上） |
| `FLATTEN_OFFLOAD` | `auto` | 16 GB 以上留在顯示卡，以下卸到 CPU |
| `FLATTEN_DEVICE` / `FLATTEN_DTYPE` | `auto` | 見「其他顯示卡」 |
| `PUBLIC_URL` | — | 手機用 http 開時提示的 HTTPS 網址（會自動從 `tailscale serve` 找） |
| `VAPID_SUBJECT` | `mailto:cabine@users.noreply.github.com` | 推播服務的聯絡資訊 |

</details>

<details>
<summary><b>選用：Claude 引擎</b></summary>

<br>

設好 `ANTHROPIC_API_KEY`，在設定頁切換引擎，可以得到更細的描述，或把伺服器放在沒有顯示卡的機器（再加 `LOCAL_ENGINE=off`）。每張照片一次呼叫就找出衣物、寫好屬性；去背和顏色仍在本機。11 張照片的測試裡每張 US$0.0011–0.0022。`CLAUDE_BUDGET_USD` 可以設上限。

</details>

## 隱私

- 照片在你的電腦上處理。除非打開 Claude 引擎，否則什麼都不上傳；打開時也只送正在辨識的那張。
- 天氣只在定位或規劃旅行時，把大約的座標送給 Open-Meteo。
- 購物網址由你的伺服器去抓；私人和區網位址會被拒絕。
- 行事曆網址存在 `data/`，只讀今天的行程標題。
- 推播透過瀏覽器的推播服務送出，端對端加密。

## 開發

```bash
npm test             # 穿搭規則、打包、洗衣、翻譯（不用模型，一秒內跑完）
npm run test:e2e     # 用無頭瀏覽器跑整個 App，加上線上試用版
npm run eval         # testdata/ 的辨識準確度
```

前端是原生 JS 模組，不用打包。程式裡的中文就是翻譯的 key，`public/js/i18n/en.js` 對應到英文，要加新語言就複製那個檔。CI 會跑測試、冒煙測試和 Docker 建置；推到 `main` 會重新部署[線上試用](https://mintguesss.github.io/cabine/)，打 `v*` tag 會發布 Docker 映像。

歡迎貢獻，特別是新語言、授權清楚的辨識失敗照片，以及 AMD 或 Apple Silicon 的測試回報。

## 授權

[MIT](LICENSE)。模型從 Hugging Face 下載，各有自己的授權，全部允許商用。試用版和截圖裡的衣服不是真實商品、人物也不是真人：都是在本機用 FLUX.2 [klein] 生成的。
