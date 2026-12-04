# PayPal 收款與授權碼簽發

收款郵箱：**cao417090217@gmail.com**

> 2026-12 起授權改為 Ed25519 簽名授權碼（`ATLAS2.…`）。舊版用訂單號在網頁或軟體裡「算出」`ATLAS-` 兌換碼的方式已作廢，見 [`LEGACY-CODES-VOID.md`](LEGACY-CODES-VOID.md)。收款方式後續會改為支付寶 AI 付（另案處理）；本文件只描述目前的 PayPal 人工核單。

## 最低限度

1. **PayPal 帳戶**已註冊，且能登入
2. 郵箱 `cao417090217@gmail.com` 在 PayPal 裡是**已確認**狀態
3. 帳戶**允許收款**（個人帳戶通常即可收 $0.99；若被限制，升級 Business）
4. 能收 **USD**（按鈕幣別是 USD）
5. **不需要** API Client ID 也能用官網「$0.99 購買」按鈕

買家付完會收到收據郵件，裡面有 **Transaction ID**（訂單號）。

## 人工核單與簽發（Worker 上線前）

1. 買家付款 → 你在 PayPal 活動記錄看到款項
2. 買家把 Transaction ID 寄給你
3. 你在本機簽發（私鑰從倉庫外檔案讀，不經命令列參數）：
   ```powershell
   $env:ATLAS_LICENSE_KID = "2026-12-a"
   $env:ATLAS_LICENSE_SIGNING_KEY_FILE = "D:\secure\atlas-2026-12-a.pem"
   node scripts/gen-license.mjs <Transaction ID>
   ```
4. 把輸出的 `ATLAS2.…` 授權碼回覆給買家

第一次使用前要先產生密鑰並把公鑰加進公鑰環，見 [`KEY-ROTATION.md`](KEY-ROTATION.md)。

## 自動簽發（以後）

付款通知（支付寶異步通知或 PayPal Webhook）→ Cloudflare Worker 驗證通知簽名 → 用 Worker secret `LICENSE_ED25519_PRIVATE_KEY`（ymz-atlas 專用鑰匙，不與 Bead Atlas 共用）簽發授權碼。API 憑證與簽名私鑰都只放 Worker secrets，**千萬別**放進 GitHub。
