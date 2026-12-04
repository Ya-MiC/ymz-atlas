# 星圖 Atlas

本機資料宇宙：**星雲圖 · 樹圖 · 等高線**  
Vue 3 + Tauri 2 + Rust · **$0.99 買斷** · PayPal：`cao417090217@gmail.com`

| | |
|---|---|
| 官網（含下載引導） | https://ya-mic.github.io/ymz-atlas/ |
| 授權說明 | https://ya-mic.github.io/ymz-atlas/redeem.html |
| 下載 exe / msi | https://github.com/Ya-MiC/ymz-atlas/releases/latest |
| 源碼 | https://github.com/Ya-MiC/ymz-atlas |

## 使用者：付款 → 取得授權碼 → 下載 → 啟用

> **舊版 `ATLAS-XXXX-…` 兌換碼已全部作廢**（舊對稱密鑰曾公開，可被偽造）。已付款用戶請憑 PayPal 收據換發，見 [`docs/LEGACY-CODES-VOID.md`](docs/LEGACY-CODES-VOID.md)。

1. **付款** [PayPal $0.99](https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=cao417090217%40gmail.com&item_name=Atlas%20Official%20Build%20v0.1&amount=0.99&currency_code=USD)  
2. 收據複製 **Transaction ID**（訂單號），寄給作者
3. 作者核對後回覆一組 `ATLAS2.…` 授權碼（Ed25519 簽名，由持有私鑰的伺服端或作者本機簽發）
4. 到 [Releases](https://github.com/Ya-MiC/ymz-atlas/releases/latest) 下載 **Windows 安裝包（.exe / .msi）** 並安裝
5. 打開軟體，貼上**授權碼** → **啟用**（離線驗證，軟體裡只有公鑰）

1.x **免費更新**。源碼 MIT；付費購買官方構建與維護。

PayPal 收款準備說明：[`docs/PAYPAL.md`](docs/PAYPAL.md)

## 開發者

```bash
git clone https://github.com/Ya-MiC/ymz-atlas.git
cd ymz-atlas
pnpm install --config.dangerouslyAllowAllBuilds=true
pnpm tauri dev          # 需要 VS C++ Build Tools + WebView2
pnpm tauri build        # 產出 exe/msi
pnpm test               # 授權碼單元測試（含 Node 簽發 → Rust 驗證）
pnpm test:rust          # src-tauri/atlas-license 的 Rust 單元測試
pnpm check:secrets      # 確認倉庫與 dist 無舊密鑰、無私鑰
```

授權簽發只能在伺服端或持有私鑰的本機進行：密鑰產生、`wrangler secret put`、輪換與撤銷見 [`docs/KEY-ROTATION.md`](docs/KEY-ROTATION.md)。私鑰永不進倉庫。

請在 **NTFS** 磁碟開發（exFAT 會讓 pnpm 失敗）。

## License

MIT © 晏銘湛箴 / Ya-MiC
