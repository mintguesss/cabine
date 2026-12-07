# Add to Cabine from the iPhone share sheet

iOS doesn't let home-screen web apps receive shared photos, so a small Shortcut uploads them to your Cabine server instead. Next time you open **Add** in Cabine, a button shows how many photos are waiting.

Your iPhone needs to reach the server (same Wi-Fi, or Tailscale). In Cabine, **Settings → iPhone Shortcut** shows the address and, for family members, the profile code.

## Build the Shortcut (once)

1. Open **Shortcuts** → **+** → name it **Add to Cabine**.
2. Tap the **ⓘ** button → turn on **Show in Share Sheet**. Under *Receive*, keep only **Images**.
3. Add **Repeat with Each** → *Shortcut Input*.
4. Inside the repeat, add **Convert Image** → *Repeat Item* → **JPEG** (iPhone photos are HEIC, which Cabine can't read).
5. Add **Get Contents of URL**:
   - URL: the address from Cabine's settings, for example `http://my-pc.tailnet.ts.net:3187/api/inbox`
   - Method: **POST**
   - Request Body: **File** → *Converted Image*
   - Headers (only if needed):
     - `Authorization`: `Bearer your-APP_PASSWORD`, if you set `APP_PASSWORD`
     - `x-profile`: the profile code from settings, for family members other than the first person
6. After the repeat, add **Show Notification**: “Sent to Cabine”.

## Use it

Photos app (or any app) → **Share** → **Add to Cabine**. Then open Cabine → **Add** → tap the *photos arrived* button. Up to 30 photos can wait at once.

---

# 從 iPhone 分享到 Cabine（繁中）

iOS 的主畫面網頁 App 收不到「分享」，所以用一個捷徑把照片上傳到你的 Cabine 伺服器。下次在 Cabine 打開「新增」，會出現「從捷徑收到 N 張照片」的按鈕。

iPhone 要連得到伺服器（同一個 Wi-Fi 或 Tailscale）。網址和家人的個人代碼在 Cabine 的 **設定 → iPhone 捷徑**。

1. 打開「捷徑」→ **＋** → 命名為 **加到 Cabine**。
2. 點 **ⓘ** → 打開 **在分享表單中顯示**；「接收」只留 **影像**。
3. 加入 **重複每一個項目** → 「捷徑輸入」。
4. 在重複裡加入 **轉換影像** → 「重複項目」→ **JPEG**（iPhone 照片是 HEIC，Cabine 讀不了）。
5. 加入 **取得 URL 內容**：
   - URL：設定頁顯示的網址，例如 `http://my-pc.tailnet.ts.net:3187/api/inbox`
   - 方法：**POST**
   - 要求本文：**檔案** → 「轉換後的影像」
   - 標頭（需要時才加）：有設定 `APP_PASSWORD` 時加 `Authorization`：`Bearer 你的密碼`；家人（不是第一個人）加 `x-profile`：設定頁的個人代碼
6. 重複結束後加 **顯示通知**：「已傳到 Cabine」。

之後在相簿按 **分享 → 加到 Cabine**，再打開 Cabine 的「新增」按那個按鈕就好。收件匣最多同時放 30 張。
