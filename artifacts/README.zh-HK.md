# Claude Artifact 版本（倉庫存貨 · 團購記錄）

[English](README.md) · **中文**

這個資料夾存放兩個 Space 的 **Claude Artifact 版本**（功能、介面、Google Sheet 都與原本的 Muse 版相同），
供人在 claude.ai 內使用。原本的 Muse 版本（`warehouse-space/`、`group-buy-space/`）已經移除，
仍然保留在 git 歷史中。

| Artifact | 資料夾 | Google Sheet |
| --- | --- | --- |
| 倉庫存貨 | [`warehouse/`](warehouse/) | 「倉庫存貨 - Demo Co.」 |
| 團購記錄 | [`groupbuy/`](groupbuy/) | 「團購記錄 - Demo Co.」 |

落貨記錄已經併入倉庫 app，成為它的「落貨」分頁（原始碼：[`warehouse/src/orders/`](warehouse/src/orders/)；
外殼和分頁列：[`warehouse/src/App.tsx`](warehouse/src/App.tsx)，存貨／出入記錄：[`warehouse/src/StockArea.tsx`](warehouse/src/StockArea.tsx)）。
「落貨」分頁是**網頁版專用**：它要同時讀取兩張 Sheet（落貨單＋存貨名稱對應），Artifact 一次只連接一張 Sheet，
所以 Artifact 版的倉庫只有「存貨／出入記錄」兩個分頁。規則見上一層 [README](../README.zh-HK.md)「落貨」一節。
（作品集示範版也有這個分頁，因為它的範例 Sheet 全部都在瀏覽器內。）

## 與原本 Muse 版本的分別

- 沒有伺服器：Artifact 頁面透過 `mcp` capability 直接呼叫**使用者自己的 claude.ai Google Sheets connector**
  （只使用 `get_values`、`get_spreadsheet`、`update_spreadsheet` 三個工具）。第一次打開時會要求你允許。
- 所有寫入都是**一個 `batchUpdate`**（`updateCells` / `appendCells` / `deleteDimension`），只寫入有改動的儲存格，
  文字以 `stringValue` 儲存，所以條碼開頭的 0 不會消失。
- 規則不變：用 A 欄貨品編號 Key／訂單編號找行、寫入前重新讀取、數量不會變成負數、補貨架是純狀態轉換、
  「Space 更新狀態」只更新兩行。完整規則見上一層的 [README](../README.zh-HK.md)。
- 條碼掃描：Artifact 內無法開啟即時相機，所以改用「拍照／選取相片掃碼」。
- 自動更新：頁面開着時每 60 秒自動重新讀取一次 Sheet（倉庫：存貨清單＋Sheet 狀態，出入記錄只在查看時讀取；團購：目前選取的那個星期；落貨不會定時讀取，離開超過 10 分鐘再切換回去才重新讀取；沒有顯示中的分頁一律不讀取），
  切換回 app 時也會立即重新讀取。手機鎖屏或切換到其他 app 時不會讀取。間隔設定在 [`shared/refresh.ts`](shared/refresh.ts)。
- 直接輸入數字修改存量（盤點格）：寫入前會核對 Sheet 目前的數量是否與你看到的相同，不同就不寫入、彈出提示，並顯示最新數量，
  這樣就不會覆蓋同事剛剛改過的數字。「＋／－」、入貨、出貨本身是「加減多少」，從來不會覆蓋。
- 倉庫存貨之後新增了：兩個搜尋格（左邊只搜數字貨品編號 Key；右邊搜名稱／條碼／備註）、每件貨品可打開查看自己的出入記錄。

## Build

```bash
cd artifacts
npm install --legacy-peer-deps
node build.mjs warehouse "倉庫存貨"   # → dist/warehouse.html（單一 HTML 檔）
node build.mjs groupbuy  "團購記錄"   # → dist/groupbuy.html
npx tsc -p tsconfig.json              # 型別檢查（倉庫連落貨分頁、團購、shared）
```

網頁版（Vercel）不使用 `build.mjs`：在 repo 根目錄執行 `npm run build`（[`build-web.mjs`](build-web.mjs)）
會產生兩個 app（倉庫連落貨分頁、團購）；「落貨」分頁只會在網頁版出現。

產生的 `dist/*.html` 就是整個 Artifact（JS + CSS 全部 inline）。發佈時要宣告 capability：

```json
{ "mcp": { "servers": [ { "server": "Google Sheets",
  "tools": ["get_values", "get_spreadsheet", "update_spreadsheet"] } ] } }
```

## 測試

`test/mock.js` 是一個假的 Google Sheets connector（Sheet 存放在記憶體中），用 Playwright 打開 `dist/*.html`
執行介面操作流程，再檢查寫入 Sheet 的儲存格：

```bash
pip install playwright && playwright install chromium
cd test && python3 run_gb.py
node run_wh.mjs                       # 倉庫：Artifact 版（dist/warehouse.html）全部功能 + 網頁版（要先在根目錄執行 npm run build）
                                      #   各種權限組合：存貨／出入記錄／落貨分頁、閱讀／寫入、分頁切換、#hash、?app=orderslip
node run_gb_note.mjs                  # 團購員工備註（J 欄）：新增／修改／清除、同事改過的不會被覆蓋、J 欄被佔用時不會亂寫
node run_gb_custnote.mjs              # 團購備註篩選（客人備註／員工備註）、客人備註藍色框
```
