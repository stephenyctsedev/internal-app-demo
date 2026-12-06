# Claude Artifact versions (Warehouse Stock · Group Buy Pickup)

**English** · [中文](README.zh-HK.md)

This folder holds the **Claude Artifact versions** of the two Spaces (features, UI and Google Sheets are
the same as the original Muse versions), for use inside claude.ai. The original Muse versions
(`warehouse-space/`, `group-buy-space/`) have been removed; they are still in the git history.

| Artifact | Folder | Google Sheet |
| --- | --- | --- |
| Warehouse Stock (`倉庫存貨`) | [`warehouse/`](warehouse/) | `倉庫存貨 - Demo Co.` |
| Group Buy Pickup (`團購記錄`) | [`groupbuy/`](groupbuy/) | `團購記錄 - Demo Co.` |

Order slips has been merged into the warehouse app as its "Order slips" section (source:
[`warehouse/src/orders/`](warehouse/src/orders/); the shell and tab bar: [`warehouse/src/App.tsx`](warehouse/src/App.tsx);
stock / stock log: [`warehouse/src/StockArea.tsx`](warehouse/src/StockArea.tsx)). The "Order slips" section
is **web app only**: it reads two Sheets at once (the order slips and the stock Sheet for names), and an
Artifact connects to one Sheet at a time, so the Artifact version of the warehouse has only the "Stock /
Stock log" sections. The rules are in the "Order slips" section of the top-level [README](../README.md).
(The portfolio demo build has the section too, since its sample Sheets all live in the browser.)

## Differences from the original Muse versions

- No server: the Artifact page uses the `mcp` capability to call **the viewer's own claude.ai Google
  Sheets connector** directly (only three tools: `get_values`, `get_spreadsheet`, `update_spreadsheet`).
  The first time it opens, it asks for your permission.
- Every write is **one `batchUpdate`** (`updateCells` / `appendCells` / `deleteDimension`) that writes only
  the changed cells. Text is stored as `stringValue`, so leading zeros in barcodes are kept.
- The rules don't change: find rows by the column A item code / order number, re-read before writing,
  quantities never go negative, shelf refill is a pure status change, and the `Space 更新狀態` tab only
  ever has two rows updated. The full rules are in the top-level [README](../README.md).
- Barcode scanning: an Artifact can't open a live camera, so it scans from a photo taken or picked.
- Auto refresh: while the page is open it re-reads the Sheet every 60 seconds (warehouse: the stock list
  and Sheet status, plus the movement log only while it is being viewed; group buy: the week currently
  selected; order slips never polls and re-reads only when you come back after 10 minutes; sections not on
  screen are never read), and re-reads straight away when you switch back to the app. Nothing is read while the phone
  is locked or another app is in front. The interval is in [`shared/refresh.ts`](shared/refresh.ts).
- Typing a number to set a stock count (the count box): before writing, it checks that the Sheet still
  holds the number you saw. If not, nothing is written, a notice pops up and the latest number is shown,
  so you never overwrite a change a colleague just made. "＋ / −", stock in and stock out are "add or
  subtract this many", so they never overwrite anything.
- Added to Warehouse Stock since: two search boxes (left: numeric item code only; right: name / barcode /
  notes), and each item can open its own movement history.

## Build

```bash
cd artifacts
npm install --legacy-peer-deps
node build.mjs warehouse "倉庫存貨"   # → dist/warehouse.html (a single HTML file)
node build.mjs groupbuy  "團購記錄"   # → dist/groupbuy.html
npx tsc -p tsconfig.json              # typecheck (warehouse with order slips, group buy, shared)
```

The web app (Vercel) doesn't use `build.mjs`: `npm run build` in the repo root ([`build-web.mjs`](build-web.mjs))
builds both apps (warehouse with order slips, group buy); the "Order slips" section only appears in the web
app.

The resulting `dist/*.html` is the whole Artifact (all JS and CSS inline). When publishing it, declare the capability:

```json
{ "mcp": { "servers": [ { "server": "Google Sheets",
  "tools": ["get_values", "get_spreadsheet", "update_spreadsheet"] } ] } }
```

## Test

`test/mock.js` is a fake Google Sheets connector (Sheets held in memory). Playwright opens `dist/*.html`,
runs through the UI, then checks the cells that were written to the Sheet:

```bash
pip install playwright && playwright install chromium
cd test && python3 run_gb.py
node run_wh.mjs                       # warehouse: Artifact version (dist/warehouse.html), every feature + web app (run npm run build in the repo root first)
                                      #   every permission mix: stock / log / order slips sections, view / edit, switching sections, #hash, ?app=orderslip
node run_gb_note.mjs                  # group buy staff note (column J): add / edit / clear, a colleague's change isn't overwritten, a J column used for something else is left alone
node run_gb_custnote.mjs              # group buy note filters (customer note / staff note), customer note box
```
