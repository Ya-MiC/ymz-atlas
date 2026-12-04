# 授權簽名密鑰：產生、存放、輪換與撤銷

適用：星圖 Atlas 授權碼（`ATLAS2.…`，Ed25519）。驗證程式在 `src/license-verify.ts`（網頁模式）與 `src-tauri/atlas-license`（桌面版），兩者讀同一份公鑰環 `src/license-keyring.json`。

## 原則

1. **私鑰永不進 Git、永不進日誌、永不進前端或 `website/`。** 倉庫只放公鑰。
2. 正式私鑰只存在兩個地方：Cloudflare Worker secret（自動簽發用），以及本人離線保管的一份備份（例如加密隨身碟或密碼管理器）。
3. 每把密鑰有固定的 `kid`（小寫，建議用年月加序號，例如 `2026-12-a`；`sandbox-` 開頭保留給沙箱）。授權碼的 payload 帶 `kid`，應用按 `kid` 在公鑰環裡選公鑰驗證。
4. 公鑰環可同時放多把公鑰；`status` 為 `active`（可簽發）、`retired`（不再簽發，但舊授權碼仍有效）、`revoked`（全部失效）。
5. 撤銷清單隨應用發佈：`revokedKids`（整把鑰匙作廢）、`revokedLicenseIds`（個別授權碼作廢，填授權碼 payload 裡的 `lid`，不填訂單號，避免公開買家資料）。
6. 舊對稱方案登記為 `legacy-sha256-v1`，永久列在 `revokedKids`，舊 `ATLAS-` 兌換碼一律拒絕。

## 名稱約定

| 名稱 | 放哪裡 | 內容 |
|---|---|---|
| `LICENSE_ED25519_PRIVATE_KEY` | Cloudflare Worker secret（與 ymzz-bead-atlas PR-D 的 `workers/pay` 同名） | Ed25519 私鑰，PKCS#8 PEM |
| `LICENSE_SIGNING_KID` | Worker 的普通變數（`wrangler.toml` 的 `[vars]`） | 目前用來簽發的 `kid`（不是秘密） |
| `ATLAS_LICENSE_SIGNING_KEY_FILE` | 只在本機（離線腳本） | 私鑰檔路徑（必須在倉庫目錄之外）；也可用 `ATLAS_LICENSE_SIGNING_KEY` 直接放內容 |
| `ATLAS_LICENSE_KID` | 只在本機（離線腳本） | 簽發用 `kid` |

**兩個產品絕不共用簽名鑰匙。** ymz-atlas 的私鑰要放在「簽發 ATLAS2. 授權碼的那個 Worker」；不要放進 Bead Atlas 的 Worker（`bead-atlas-pay`），那個 Worker 的 `LICENSE_ED25519_PRIVATE_KEY` 只放 Bead Atlas 自己的鑰匙。

## 第一次設定（本人操作）

需要 Node.js 23.6 以上（或在 Node 22 加 `--experimental-strip-types`）。

```powershell
# 1. 產生密鑰對。私鑰只寫到你指定的倉庫外檔案，終端只顯示公鑰
node scripts/license-keygen.mjs --kid 2026-12-a --out D:\secure\atlas-2026-12-a.pem

# 2. 把終端輸出的那段 JSON（只有公鑰）加進 src/license-keyring.json 的 "keys" 陣列，提交、開 PR、合併後發版
#    在這一步之前，任何人都無法啟用新版軟體（公鑰環是空的）

# 3. 把私鑰放進 Cloudflare Worker secret（在簽發 ATLAS2. 的 Worker 專案目錄執行；目前尚無此 Worker，見文末「與 Bead Atlas 的相容性」）
Get-Content -Raw D:\secure\atlas-2026-12-a.pem | npx wrangler secret put LICENSE_ED25519_PRIVATE_KEY
#    macOS / Linux：npx wrangler secret put LICENSE_ED25519_PRIVATE_KEY < ~/secure/atlas-2026-12-a.pem
#    wrangler 會要求你登入 Cloudflare；這一步只有本人能做

# 4. 在 Worker 的 wrangler.toml 設定 LICENSE_SIGNING_KID = "2026-12-a"（kid 不是秘密）

# 5. 把私鑰檔另外備份到離線位置，然後可從工作電腦刪除
```

在 Worker 尚未上線前，可以用本機離線簽發（人工核單）：

```powershell
$env:ATLAS_LICENSE_KID = "2026-12-a"
$env:ATLAS_LICENSE_SIGNING_KEY_FILE = "D:\secure\atlas-2026-12-a.pem"
node scripts/gen-license.mjs <訂單號>
```

腳本會先確認私鑰對應的公鑰和公鑰環裡的 `kid` 一致，簽完再用應用同一套驗證自檢，然後只輸出授權碼。

## 例行輪換（建議每年一次，或換人經手時）

1. 產生新密鑰：`node scripts/license-keygen.mjs --kid 2027-12-a --out <倉庫外路徑>`。
2. 發一版：把新公鑰以 `active` 加進公鑰環，舊鑰匙仍保留。這一版發出後，新舊授權碼都能驗。
3. 等大多數用戶更新到含新公鑰的版本後，把 Worker secret 換成新私鑰：`wrangler secret put LICENSE_ED25519_PRIVATE_KEY`，並把 `LICENSE_SIGNING_KID` 改成新 `kid`。從此只用新鑰簽發。
4. 再發一版：把舊鑰匙的 `status` 改成 `retired`。已簽出的舊授權碼仍然有效，但舊私鑰不再使用；可銷毀舊私鑰的工作副本，只留離線備份或全部銷毀。

## 私鑰洩漏（緊急）

1. 立刻在 Cloudflare 把 `LICENSE_ED25519_PRIVATE_KEY` 換成新私鑰（先按上面第 1 步產生），`LICENSE_SIGNING_KID` 改成新 `kid`。
2. 發一版：新公鑰加入公鑰環；洩漏的 `kid` 放進 `revokedKids`（或 `status` 改為 `revoked`）。這會讓**該 kid 簽出的所有授權碼失效**，包括真實買家的。
3. 依付款紀錄（支付寶／PayPal 後台）為受影響的真實買家用新鑰重簽，主動寄出新授權碼。
4. 在 README 與官網發公告，說明哪個 `kid` 作廢、怎麼換發。

## 撤銷單一授權碼

退款、拒付或確認外流時，把該授權碼 payload 的 `lid` 加進 `revokedLicenseIds` 並發版。`lid` 可用下列方式從授權碼取出（不需要私鑰）：

```bash
node -e "const t=process.argv[1].split('.')[1];console.log(JSON.parse(Buffer.from(t,'base64url')).lid)" "ATLAS2.…"
```

## 限制（如實說明）

- 撤銷清單隨版本發佈，用戶不更新就看不到最新撤銷；之後可由 Worker／KV 提供線上撤銷清單作補充，但離線驗證仍是主路徑。
- 這是 MIT 開源軟體，有能力的人可以自行修改源碼去掉授權檢查；授權碼保護的是「官方構建與維護」的收款，不是 DRM。

## 沙箱授權碼

`kid` 以 `sandbox-` 開頭、或 payload 帶 `"env":"sandbox"` 的授權碼，在正式版一律拒絕。沙箱公鑰**永遠不要**加進 `src/license-keyring.json`。原因：沙箱買家帳號人人可得，若沙箱授權碼有效等於免費授權。

## 與 Bead Atlas（ymzz-bead-atlas PR-D，`BEAD1.`）的相容性

兩個產品用**同一個信封**：`<PREFIX><payload b64url>.<sig b64url>`，簽名內容是 ASCII `<PREFIX><payload b64url>`，payload 欄位 `v, kid, prod, lid, ord, iat[, env]`，驗證順序相同，公鑰環形狀相同，私鑰格式都是 PKCS#8 PEM。

| | ymz-atlas（本倉庫） | ymzz-bead-atlas（PR-D） |
|---|---|---|
| 前綴 | `ATLAS2.` | `BEAD1.` |
| `prod` | `ymz-atlas` | `ymzz-bead-atlas` |
| 公鑰環 schema | `ymz.atlas.license-keyring/1` | `ymzz.bead-atlas.license-keyring/1` |
| 舊碼 | `ATLAS-XXXX-…` 全部作廢 | 無 |

前綴與 `prod` 不同，所以一個產品的授權碼在另一個產品驗不過（單元測試 `bead_prefix_and_product_rejected` 覆蓋）。

**待後續處理：** PR-D 的 Worker 目前只簽 `BEAD1.`。ymz-atlas 要自動簽發，需要另開一個 Worker（或讓 Worker 支援多產品、每個產品各自的 secret 與 kid），把 `scripts/license-core.mjs` 的 `issueLicense` 接上付款通知。在那之前用 `scripts/gen-license.mjs` 人工簽發。
