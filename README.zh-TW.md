# okzLdap

一款用於透過圖形介面瀏覽與編輯 LDAP 伺服器的桌面用戶端。
操作體驗參考了 Apache Directory Studio（左側為目錄樹，中間為項目編輯，底部為操作記錄），
並做了輕量化與簡化。與 okzMongo 採用相同的架構（Tauri v2 + React 19 + Rust）。

**其他語言 / Other languages:**
[日本語](README.md) | [English](README.en.md) | [中文（简体）](README.zh-CN.md) | [한국어](README.ko.md)

---

## 主要功能

- **連線管理**：新增、編輯、刪除連線設定；測試連線（顯示基點 DN 清單）
- **連線方式**：無（明文）/ StartTLS / LDAPS。支援略過憑證驗證（適用於自簽憑證）
- **透過 SSH 連線**：經由跳板伺服器連線 LDAP（使用私密金鑰檔案或密碼驗證）
- **目錄樹**：按需載入，展開 連線 → 基點 DN → 子項目。對於會回傳 `hasSubordinates` 的伺服器，沒有子項目的節點不顯示箭頭
- **項目編輯**：以表格編輯屬性與值，只將變更部分以 Modify 送出（自動判斷新增、取代、刪除）。二進位屬性為唯讀
- **可新增屬性的提示**：依據項目的 objectClass 讀取結構描述，並將可新增的屬性以候選形式顯示（必填屬性標示 `*`）。在屬性名稱後輸入 `;` 時，也會提示 `lang-ja`、`phonetic` 等選項（例如 `cn;lang-ja;phonetic`）
- **新增項目**：以「名稱: 值」的形式輸入 DN 與屬性後新增
- **LDIF 匯出與匯入**：可將整個連線或所選項目以下的內容匯出為 LDIF（RFC 2849），並逐筆匯入 LDIF（失敗的項目可在清單中確認）
- **刪除**：刪除項目（含有子項目的項目會被伺服器拒絕）
- **搜尋**：指定基點、範圍（僅基點 / 僅一層 / 整個子樹）與過濾器。最多顯示 1000 筆結果
- **操作記錄**：連線、讀取、搜尋、變更、刪除以及 LDIF 匯入匯出，都會在底部面板顯示時間、耗時與成功與否
- **環境政策**：為每個連線設定環境類型（正式 / 預備 / 開發），並為每種環境、每種操作設定「允許 / 警告 / 禁止」。正式環境中的刪除等操作會要求確認，被禁止的操作不會執行（可透過標題列的 ⚙ 修改）
- **多語言**：支援 18 種語言（見下文）。可在狀態列切換，初始語言依作業系統自動判斷

## 執行環境

- Rust（stable）與 Cargo
- Node.js（建議 18 以上）與 npm
- Linux：Tauri 的執行環境，例如 WebKit2GTK 4.1（參見 [Tauri 前置需求](https://tauri.app/start/prerequisites/)）
- 選用：Windows 交叉編譯（`build-windows.sh`）需要 cargo-xwin / clang / lld 等

LDAP 通訊使用純 Rust 實作的 `ldap3` crate，TLS 使用 rustls，因此不需要 OpenSSL。
SSH 連線使用 `russh`。

## 建置

```bash
./build.sh
```

執行檔會產生在 `src-tauri/target/release/okzldap`。在 Wayland 環境下，為避免 WebKit 繪製問題，
請與 `build.sh` 相同，以 `GDK_BACKEND=x11` 與 `WEBKIT_DISABLE_DMABUF_RENDERER=1` 啟動（`install.sh` 建立的桌面項目已預先設定）。

開發時可用以下指令同時啟動 Tauri 與 Vite。

```bash
npm install
GDK_BACKEND=x11 npx tauri dev
```

## 安裝

```bash
./build.sh      # 先建置
./install.sh
```

- 將執行檔安裝到 `~/bin/okzldap`（透過暫存檔替換，執行中也能更新）
- 將圖示放到 `~/.local/share/icons/hicolor/128x128/apps/okzldap.png`
- 建立選單項目 `~/.local/share/applications/okzldap.desktop`

若 `~/bin` 不在 PATH 中，請在 `~/.bashrc` 等檔案中加入 `export PATH="$HOME/bin:$PATH"`。

## 多語言支援

支援以下語言。可透過狀態列的「語言」切換，所選語言在下次啟動時仍會保留。

日本語 / 中文（简体）/ 中文（繁體）/ 한국어 / Русский / Қазақша / Español / Português / Français / Deutsch / Italiano / Nederlands / Svenska / Norsk / العربية / ไทย / Tiếng Việt / English

- 文案位於 `src/locales/`。基準為 `ja.ts`，由於 `Messages = typeof ja`，其他語言檔案中遺漏的鍵會在建置時被偵測出來
- 後端錯誤以翻譯鍵回傳，由前端翻譯成目前的語言（`src/errors.ts`）
- 若要新增語言，請在 `src/locales/` 建立與 `ja.ts` 相同鍵的翻譯檔，並在 `src/i18n.ts` 的 `LOCALES` 中註冊

## 透過 SSH 連線

在連線設定表單的「SSH 通道」中啟用「透過 SSH 連線」，然後填入 SSH 主機、連接埠與使用者名稱。

- 指定私密金鑰檔案時使用金鑰驗證，否則使用密碼驗證
- SSH 密碼同樣以 AES-256-GCM 加密儲存
- 暫不支援以 SSH 代理程式（agent）驗證

## 環境政策

- 在連線設定中選擇環境類型，預設為「開發」
- 涵蓋 6 種操作：新增項目、修改屬性、刪除項目、變更密碼、變更照片、匯入 LDIF
- 「警告」會跳出確認對話框，「禁止」則不執行。設定依瀏覽器保存
- 此判斷在前端進行，作為安全防護，無法取代伺服器端的權限

## 資料儲存位置

| 內容 | 位置 |
|---|---|
| 連線設定 | `~/.local/share/info.okazoh.okzldap/connections.json`（權限 600） |
| 密碼加密金鑰 | `~/.local/share/info.okazoh.okzldap/key.bin` |

密碼以 AES-256-GCM 加密儲存（帶有 `enc:` 前綴）。
若刪除金鑰檔案，已儲存的密碼將無法解密，此時請開啟連線設定重新輸入密碼。

## 限制事項（目前版本）

- 不支援目錄樹中的重新命名（ModifyDN）、屬性型別選項（`;binary` 以外）的指定，以及結構描述驗證
- 搜尋結果最多 1000 筆
- 連線中變更連線設定，將於下次連線時生效
- 日期、UUID 等營運屬性會顯示在清單中，但編輯時與一般屬性相同送出（伺服器拒絕時會顯示錯誤）
- LDIF 匯入僅支援新增。已存在的 DN 會回報為失敗且不會覆寫。僅支援 `changetype: add`
- SSH 連線不驗證主機金鑰（與 okzMongo 相同的處理方式）。本工具假設在可信任的網路中使用
- 透過 SSH 使用 LDAPS / StartTLS 時，憑證的主機名稱不符，可能需要「略過憑證驗證」
- 可新增屬性的提示僅在項目編輯畫面顯示（新增項目的對話框中不顯示）

## 授權

MIT（參見 [LICENSE](LICENSE)）
