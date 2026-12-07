# Cabine 衣櫃

[English](README.md) · **繁體中文**

![Cabine：拍下衣服 → 商品圖 → 穿搭 → 試穿](docs/images/hero.jpg)

拍下衣服 → 自動找出每件衣物、去背、校正光線、辨識屬性 → 存進衣櫃 → 依天氣和場合，用你**有的**衣服配穿搭。
PWA，可以加到手機主畫面，出門也能用（透過 Cloudflare Tunnel）。

**[線上試用 →](https://mintguesss.github.io/cabine/)**（示範衣櫃，穿搭推薦、旅行打包、日誌都在瀏覽器裡跑；新增衣物和試穿要安裝在自己的電腦。）

**預設完全免費**：辨識全部用本機開源模型，照片不外傳。想要更細的描述，或要把伺服器放到沒有顯示卡的雲端，可以改用 Claude Haiku 5.5（選用、要付費）。

## 啟動

需要 Node.js 22.9 以上。Windows 一鍵安裝（會問要不要裝 AI 整理與試穿用的 16GB 模型）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```
```powershell
npm start
```

Linux／macOS 用 `bash scripts/setup.sh`（辨識跑在 CPU 上）。

Docker（只有辨識、跑在 CPU，沒有 AI 整理和試穿），映像檔已發布在 `ghcr.io/mintguesss/cabine`（amd64、arm64）：

```bash
APP_PASSWORD=自己取一個 docker compose up -d
```

不 clone 也可以直接跑：

```bash
docker run -d -p 3187:3187 -e APP_PASSWORD=自己取一個 -v ./data:/app/data -v ./models:/app/models ghcr.io/mintguesss/cabine
```

容器裡所有連線看起來都像來自區網，所以只要別人連得到這個埠，**一定要設 `APP_PASSWORD`**。衣櫃資料和模型放在 `./data`、`./models`。

打開 http://localhost:3187 。第一次啟動會從 Hugging Face 下載約 3.5GB 模型到 `models/`，之後離線也能用。

## 功能

- **新增衣物**：拍照、從相簿選（可一次多張）、貼上商品網址，或在手機相簿、購物 App 按「分享 → Cabine」（Android 安裝成 App 後；iPhone 用[捷徑](docs/ios-shortcut.md)）。一張照片裡有幾件就拆成幾件；穿在身上的也能拆開。
  一堆衣服攤在床上、疊在一起或塞在行李箱也會逐件切開（沒有人入鏡時）。
  順便入鏡、被遮住大半的會列出來但預設不勾，並提醒建議重拍。AI 漏掉的可以在照片上自己框。
- **AI 整理成商品圖**：把攤在床上、皺皺歪歪的衣服重畫成正面、攤平、像電商商品照的圖（本機 FLUX.2 [klein] 4B，免費）。新增後自動在背景整理，每件約 7 秒；整理後／去背／原照可以切換，不滿意可以重新整理。
- **虛擬試穿**：在設定上傳一張自己的全身照，推薦或收藏的整套、或單件衣服都能按「試穿」，看穿在自己身上的樣子（本機 FLUX.2 [klein] 4B，每張約 10～20 秒，免費、照片不外傳）。「精選」模式會畫 3 張，自動挑和衣服最像的一張。上傳全身照時會自動框好人（可以拖曳、縮放調整）；喜歡的試穿圖可以存成那套穿搭的封面。
- **衣櫃**：依類別、季節、顏色篩選；每件的屬性都能修改。
- **穿搭**：抓所在地天氣（Open-Meteo，免費免註冊），依體感溫度、場合、風格推薦，附上推薦理由；早晚溫差大的日子會配一件好穿脫的外套。可指定「一定要穿這件」、換一批、收藏、記錄今天穿了什麼。按 👍／👎 和實際穿的紀錄會讓推薦越來越合你的口味。
- **看行事曆選場合**：貼上 Google／Apple 日曆的私人 iCal（.ics）網址，今天有「客戶會議」就推上班穿搭、「婚禮」就推正式場合。
- **一週穿搭**：依未來 7 天的天氣預報和行事曆，每天排一套，整週盡量不重複。
- **旅行打包**：選城市、出發日、天數和場合，依每天的天氣預報排好穿搭，盡量重複搭配、少帶幾件，附打包清單（雨傘、襪子、防曬…）。
- **每日穿搭通知**：每天早上推播今天的天氣和建議穿搭。
- **洗衣狀態**：標成「待洗」的衣服，洗好之前不會出現在推薦和旅行打包裡；上衣穿 2 次、牛仔褲穿 5 次會問要不要送洗。
- **分享穿搭圖**：一鍵把整套畫成一張圖，手機直接開分享面板（電腦就下載）。
- **家人共用**：同一台伺服器，每個人有自己的衣櫃、推薦、穿著紀錄、試穿全身照和行事曆。
- **備份與還原**：整個衣櫃（衣物、照片、穿搭、紀錄）下載成一個檔案，換電腦時還原；每週也會自動備份到 `data/backups/`（留最近 4 份）。
- **衣櫃健檢**：利用率、每次穿著成本（填了價格才算）、好幾個月沒穿的衣服，不穿的可以封存（要賣掉或捐出）。
- **想買清單**：還在考慮的衣服先存起來（貼商品連結最方便），看能跟衣櫃裡幾件搭、推薦怎麼穿、會不會補上衣櫃缺的或跟已經有的太像，也能直接試穿；買了按一下就移進衣櫃。
- **尺寸建議**：在設定填一次身高、胸圍、腰圍等數據；商品頁的尺寸表是一般表格就會自動讀，讀不到可以貼上或自己打。依你喜歡的穿法（合身／標準／寬鬆）建議尺寸，猶豫時還能畫出不同尺寸穿起來的樣子。
- **錢花在哪裡**：依店家、品牌統計花費，以及哪家買的衣服最常穿。
- **重複購買提醒**：新增的衣服和衣櫃裡某件很像（同品項、顏色接近）會問「是同一件嗎？」；貼商品網址時也會提醒，買之前先看看。
- **日誌**：穿搭月曆、最常穿與很久沒穿的衣服、衣櫃缺什麼。
- **繁體中文／英文介面**（設定 → 語言），淺色、深色都有。
- **精品店質感的介面**：墨黑配金色、Bodoni 字樣、細的 Jost 與思源黑體加大字距。字型自己架，離線也一樣。喜歡原本的白底簡潔版，可以在設定 → 風格切成「經典」。
- 內衣也能存；只有外露型（運動內衣、bralette 等）會出現在穿搭裡。

<p align="center"><img src="docs/images/demo.gif" width="300" alt="衣櫃、今日穿搭、分享穿搭圖、試穿、旅行打包、衣櫃健檢、家人共用"></p>

![衣櫃、今日穿搭、虛擬試穿](docs/images/screens.jpg)

## 辨識流程（本機引擎）

| 步驟 | 模型（授權） | 做什麼 |
|---|---|---|
| 找物品 | Florence-2 base（MIT） | 框出照片裡每件物品 |
| 分類、屬性 | Marqo FashionSigLIP（Apache-2.0） | 約 150 種品項（牛仔褲、羅莉塔 JSK、瑪莉珍鞋、運動內衣…）、花紋、材質、風格、袖長、顏色 |
| 穿在身上 | SegFormer clothes（MIT） | 分出上衣／褲子／皮膚，去背時不會連手臂一起切 |
| 去背 | BiRefNet lite（MIT） | 細緻的邊緣 |
| 分出「這一件」 | SAM2.1 small（Apache-2.0） | 平拍時切掉黏在旁邊的床單、袋子；細的肩帶、抽繩會保留；搭在椅背上的衣服會把椅子切掉再判斷；一堆衣服時在整張照片撒 100 個點逐塊切開，SigLIP 只看切出來那塊判斷是不是衣服（約多 2 秒） |

| 整理成商品圖、虛擬試穿 | FLUX.2 [klein] 4B（Apache-2.0） | 選用，見下方「AI 整理與虛擬試穿」 |

另外還會做：白平衡（室內黃光下顏色才不會偏）、褲子和洋裝自動轉正、Lab 色彩空間量主色並對應中文色名。

測試結果：

| 測試集 | 內容 | 召回率 | 精確率 |
|---|---|---|---|
| `testdata/web`（39 張） | 網路上的穿搭、平拍照 | 94.8% | 96.3% |
| `testdata/real`（42 張） | 接近實際使用：床上、地毯、衣架、椅背、人台、鏡子自拍、背面拍的裙子、衣物特寫、羅莉塔、內衣 | 93.5% | 94.4% |
| `testdata/user`（5 張） | 自己拍的 | 100% | 100% |

有顯示卡時每張約 3～6 秒。目前比較弱的：只拍到一小角的衣服、和背景同色的針織品、羅莉塔 JSK 和上衣裙子分開穿的分辨、成套的西裝裙（常被當成洋裝）。
一堆衣服：攤開、稍微重疊的能逐件分開；摺好疊成一落的只認得最上面那件，黑色衣服塞在一起（行李箱）也分不開；衣架上一整排只露出側邊的，去背會是細長一條。

## AI 整理（選用，需要 NVIDIA 顯示卡）

把去背圖重畫成乾淨的商品圖。要另外裝 Python 環境和約 16GB 模型（NVIDIA 顯示卡 12GB 以上）。
Linux 上的 AMD 顯示卡（ROCm）和 24GB 以上的 Apple Silicon Mac（MPS，用 bf16）也會自動偵測，`scripts/setup.sh` 會裝對應的 PyTorch，**但這兩種還沒在實機上測過**。裝好後執行 `npm run flux:check`：會載入模型、畫一張小圖，印出用的裝置、精度和速度，失敗時會給建議，歡迎把結果貼到 GitHub issue。舊版 macOS 的 MPS 不支援 bf16 時會自動改用 fp16。可以用 `FLATTEN_DEVICE=cuda|mps|cpu` 強制指定裝置、`FLATTEN_DTYPE=bf16|fp16|fp32` 指定精度。`scripts/setup.ps1 -Flux` 會自動做完，也可以手動：

```powershell
py -3.11 -m venv flatten\.venv
```
```powershell
flatten\.venv\Scripts\python -m pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cu128
```
```powershell
flatten\.venv\Scripts\python -m pip install -r flatten\requirements.txt
```
```powershell
flatten\.venv\Scripts\python flatten\download.py
```

裝好後重新啟動伺服器就會自動啟用（設定頁會出現「AI 整理成商品圖」）。模型在 `flatten/server.py` 這個本機小程式裡跑，只聽 127.0.0.1。每種提示第一次用到時算好存在 `flatten/cache/`，之後就不用再載入文字編碼器，省下約 8GB 記憶體。打開穿搭頁時會先在背景把試穿要用的提示算好，按「試穿」就不用等。
在 RTX 4070 Ti（12GB）上每件約 7 秒（生成 5 秒＋去背 2 秒）。AI 是「重畫」，可能改到印花、字樣等細節；原本的去背圖和原照都會保留，也能按「重新整理」換一張。

**虛擬試穿**用 FLUX.2 klein 的多參考圖編輯：第 1 張是你的全身照，後面是這套的衣服（有整理後的商品圖就用它，沒有就用去背圖），由內而外排好，請模型「同一個人換穿這幾件」。
- 在 RTX 4070 Ti 上每張約 10 秒生成（864×1200）；第一次遇到新的類別組合要多算一次提示（約 5 秒，之後存在 `flatten/cache/`）。同一張照片＋同一套衣服的結果會存起來，再按一次直接顯示。
- 臉、髮型、姿勢、背景會保留；只試穿外套時，原本的褲子也會留著。
- 只看得出搭起來好不好看，**看不出合不合身**（模型不知道尺寸）；偶爾會多出口袋、改到字樣，腿的姿勢也可能稍微變。
- 正面、全身入鏡、光線充足的照片效果最好。全身照和試穿結果只存在 `data/images/`，換照片或刪除時會一起清掉。
- **內衣類不提供試穿**，避免被拿來把別人的照片換成內衣照。

## 設定（.env）

| 變數 | 預設 | 說明 |
|---|---|---|
| `APP_PASSWORD` | — | 登入密碼。**沒設時只允許本機、區網和 Tailscale 直接連線**，從 Tunnel 或公網進來會被擋 |
| `PORT` | `3187` | |
| `ML_DEVICE` | `cpu` | `dml` = 用顯示卡（Windows DirectML，NVIDIA／AMD／Intel 都可以） |
| `DML_DEVICE_ID` | `1` | 用第幾張顯示卡。筆電有內顯時獨顯通常是 1，桌機只有一張卡就設 0 |
| `ML_DEVICE_<模型>` | — | 個別模型改用 CPU，例如 `ML_DEVICE_SAM2=cpu`（模型：FLORENCE、SIGLIP、BIREFNET、PARSER、SAM2） |
| `ML_DTYPE_<模型>` | 顯示卡上 fp16 | BiRefNet、SegFormer、SAM2 在顯示卡上用 fp16（DirectML 上 BiRefNet 比 fp32 快約 30 倍，遮罩一樣），例如 `ML_DTYPE_SAM2=fp32` 改回。Florence 維持 fp32（fp16 會多誤判） |
| `SAM2` | 開 | `off` = 不用 SAM2（省約 200MB 顯示記憶體，去背偶爾會黏到旁邊的東西） |
| `LOCAL_ENGINE` | 開 | `off` = 不載入本機辨識模型（雲端只用 Claude 時） |
| `ANTHROPIC_API_KEY` | — | 有設才能選 Claude 引擎 |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | |
| `CLAUDE_BUDGET_USD` | 不限 | 累計花費上限，超過就拒絕呼叫（用量記在 `data/claude-usage.json`） |
| `DATA_DIR` | `data/` | 衣櫃資料和圖片存放位置 |
| `FLATTEN` | 開 | `off` = 不用 AI 整理（有裝模型也不啟動） |
| `FLATTEN_SIZE` / `FLATTEN_STEPS` | `768` / `4` | AI 整理的輸出大小與步數 |
| `TRYON_AREA` | `1048576` | 試穿輸出的像素數（預設約 100 萬像素；調小比較快） |
| `FLATTEN_FP8` | 開 | `off` = 權重改用 bf16（約 7.75GB，顯示卡 16GB 以上再關；12GB 卡和辨識模型同時用會塞爆、慢到一件 3 分鐘） |
| `FLATTEN_OFFLOAD` | `auto` | `auto` = 顯示卡 16GB 以上讓 FLUX 常駐（每張快約 1.5 秒），以下用 CPU 卸載（12GB 卡常駐會擠爆記憶體、反而更慢）；`on`／`off` 強制 |
| `FLATTEN_DEVICE` | `auto` | `cuda`（NVIDIA，或裝了 ROCm 版 PyTorch 的 AMD）、`mps`（Apple Silicon）、`cpu`（非常慢，只適合測試） |
| `FLATTEN_DTYPE` | `auto` | `bf16`、`fp16`、`fp32`（auto：顯示卡 bf16、不支援 bf16 的 Mac 用 fp16、CPU 用 fp32） |
| `VAPID_SUBJECT` | `mailto:cabine@users.noreply.github.com` | 推播通知時告訴瀏覽器推播服務的聯絡方式。推播金鑰第一次用時自動產生在 `data/.vapid.json` |

## 選用：Claude Haiku 5.5

到 [Claude Console](https://platform.claude.com/) 建立 API 金鑰，填進 `.env` 的 `ANTHROPIC_API_KEY`，重新啟動後在「設定」切換引擎。
一張照片呼叫一次（同時找物品和寫屬性），去背和量色仍在伺服器上做。
實測 11 張：每張 US$0.0011～0.0022（平均約 0.0015）、5～15 秒；本機引擎認錯的 6 張（椅背上的外套、背面拍的百褶裙、羅莉塔、圍巾…）它都認對了。
建議同時設 `CLAUDE_BUDGET_USD`。

部署到沒有顯示卡的雲端主機：設 `LOCAL_ENGINE=off` 和 `ANTHROPIC_API_KEY`。
去背仍需要 BiRefNet（約 200MB，CPU 也跑得動）；穿在身上的照片會另外載入 SegFormer。
平拍照片會用 SAM2（CPU 每件約 1 秒），主機很慢時可設 `SAM2=off`。

## 手機出門也能用：Cloudflare Tunnel

不用開路由器的埠，也不用固定 IP。以下要你自己操作（需要 Cloudflare 帳號，免費方案即可）：

1. `.env` 設好 `APP_PASSWORD`，`npm start`。
2. 安裝 cloudflared：
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
3. 先試臨時網址（不用登入，每次重開網址會變）：
   ```powershell
   cloudflared tunnel --url http://localhost:3187
   ```
   會印出 `https://xxxx.trycloudflare.com`，用手機開，輸入密碼即可。
4. 要固定網址（需要一個託管在 Cloudflare 的網域）：
   ```powershell
   cloudflared tunnel login
   ```
   ```powershell
   cloudflared tunnel create closet
   ```
   ```powershell
   cloudflared tunnel route dns closet closet.你的網域.com
   ```
   在 `%USERPROFILE%\.cloudflared\config.yml` 寫入（UUID 是 `tunnel create` 印出來的那串）：
   ```yaml
   url: http://localhost:3187
   tunnel: <Tunnel-UUID>
   credentials-file: C:\Users\你的帳號\.cloudflared\<Tunnel-UUID>.json
   ```
   之後每次啟動：
   ```powershell
   cloudflared tunnel run closet
   ```
5. 手機用 Safari／Chrome 開網址 →「加入主畫面」，就會像 App 一樣全螢幕開啟。

衣櫃資料存在電腦的 `data/`；手機會保留一份離線副本，沒網路時也看得到衣櫃（新增衣物需要連線）。

## 每日穿搭通知

在「設定 → 每日穿搭通知」選時間後開啟，每天那個時間會收到天氣和今天的建議穿搭。
- 瀏覽器只允許 **HTTPS** 網頁推播（`localhost` 例外）。Cloudflare Tunnel 本來就是 HTTPS；Tailscale 可以用 `tailscale serve` 開 HTTPS。直接用 `http://100.x.x.x:3187` 開的話沒辦法開通知。
- iPhone 要先「加入主畫面」，從主畫面開啟後才能開通知（iOS 16.4 以上）。
- 通知經過瀏覽器的推播服務（Apple／Google／Mozilla）送達，內容用 Web Push 端對端加密。
- 行事曆網址存在 `data/`，伺服器只讀今天的行程標題來決定場合。

## 商品連結

貼上網址後，伺服器會讀取頁面的商品資訊（JSON-LD、og:image）抓主圖，再跑一樣的辨識流程。
限制：要靠 JavaScript 才顯示內容、或會擋自動讀取的網站（例如部分蝦皮、淘寶頁面）可能抓不到，這時請改用截圖上傳。
只會連到公開網址（會擋內網位址，避免被拿來探測區網）。

## 開發

```powershell
npm test
```
穿搭規則、旅行打包、翻譯、行事曆的測試（不用載入模型，一秒內跑完）。GitHub Actions 會跑這些測試、語法檢查、伺服器啟動檢查和 Docker 建置。push 到 `main` 會重新部署線上試用版（`npm run build:demo` 可以在本機打包到 `dist-demo/`）；push `v*` 標籤會把 Docker 映像發布到 GHCR。

```powershell
npm run eval
```
偵測準確度（`testdata/labels.json`）。`$env:EVAL_SET="real"` 改跑實際情境照片，`"user"` 改跑自己拍的照片。

```powershell
npm run eval:cutout
```
去背總覽圖，輸出到 `testdata/eval-out/`。

- `scripts/seed-user.mjs [網址]`：把 `testdata/user/` 的照片辨識後存進衣櫃（測試用）。
- `scripts/fetch-commons.mjs`：從 Wikimedia Commons 下載測試照片並記錄授權（`testdata/real/SOURCES.json`）。
- `scripts/try-claude.mjs <照片...>`：小量測 Claude 引擎，印出結果和花費（受 `CLAUDE_BUDGET_USD` 限制）。
- `scripts/try-sam2.mjs`、`scripts/try-vlm.mjs`：SAM2 與本機視覺語言模型（Ollama）的實驗腳本。
- `scripts/try-pile.mjs`、`scripts/try-pile-sam.mjs`：一堆衣服的實驗。Florence 的候選框、切塊放大都分不開疊在一起的衣服；SAM2 撒點全部切才分得開。
  測試照片在 `testdata/pile/`（來源見 `SOURCES.json`，部分複製自 real／web）。
  試過 qwen3-vl:4b 做屬性辨識：每件 5～9 秒，準確度沒有比 SigLIP 好，所以沒有接進流程。
- 字型：Jost、Bodoni Moda、思源黑體（都是 SIL OFL 授權），伺服器從 `node_modules/@fontsource` 提供，試用版打包時一起複製。App 圖示由 `scripts/make-icons.mjs` 從 Bodoni Moda 的字形畫出來。
- 翻譯：程式裡的中文就是 key，`public/js/i18n/en.js` 對應到英文（介面句子，加上一份詞彙表，讓「炭灰千鳥格西裝外套」這種品名能拆字翻成 Charcoal houndstooth blazer）。伺服器的訊息也用同一份。
- `testdata/user/` 是自己拍的照片，**只用來測試，不拿來訓練，也不要公開**。

## 授權

程式碼採用 [MIT](LICENSE)。用到的模型各有授權（見上表，都可商用）；示範圖用的衣物照片來源見 [docs/CREDITS.md](docs/CREDITS.md)。
