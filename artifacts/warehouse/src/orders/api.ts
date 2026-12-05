// 落貨記錄 — direct-mode data layer (port of the Space's server actions).
//
// The 落貨單 Sheet「落貨單 - Demo Co.」holds only what is unique to
// each order day: which items (貨品編號) and how many (落貨數量), grouped
// by paper-form page. Everything else about an item — 中文名、英文名、
// 包裝/規格、單位 — is joined LIVE at read time from the warehouse stock
// Sheet「倉庫存貨 - Demo Co.」(Sheet1), keyed by the column-A
// 貨品編號. So when an item is later added to the stock Sheet, it shows
// up here with its name automatically — nobody has to back-fill the
// order Sheet, and the order Sheet's own name columns (a frozen copy
// from when the order was transcribed) are ignored.
//
// 落貨單 tab layout (one tab per order day, named by date, header
// frozen): A 頁 · B 貨品編號 · C 中文名 · D 英文名 · E 包裝/規格 ·
// F 落貨數量 · G 單位 · H 備註 · I 實收數量 · J 送貨單號 — of these
// only A, B, F, H, I and J are read here (H only for genuine handwritten
// notes; the old 倉存冇呢隻 marker is no longer trusted — that flag is
// now computed from the live join). I 實收數量 is what the warehouse
// actually delivered the next day (blank = 未到貨 yet); it never
// overwrites F 落貨數量. J 送貨單號 is the Delivery Order number
// (e.g. #99313) the received quantity came on.
// RMD items (包裝/規格 contains "RMD") are the exception to the
// received-vs-ordered comparison: Stephen orders them by the case
// （落貨數量 = 箱數）, and the weight is only written when the goods
// arrive （實收數量 = actual KG). The two numbers are in different
// units and are never compared — an RMD row is only 未到貨 (blank
// 實收） or recorded; it is never 送少咗 / 送多咗.
// Dragon River （龍江） items — stock 中文名 contains 龍江 or 英文名
// contains "Dragon River" — get the same treatment: Stephen orders
// them by the case (he writes "1cs"; a bare number would be read as
// one small package), and the number of packs inside each case varies,
// so 實收數量 is the actual pack count （包）. The two numbers are in
// different units and are never compared either.
// Rows with a blank 貨品編號 are handwritten descriptions with no code
// (e.g. 肉卷盒9x9): their 中文名欄 text IS the description and is shown
// as-is.
//
// Stock Sheet1 layout (columns frozen by Stephen): A 貨品編號 ·
// B 來源貨單 · C 英文名 · D 中文名 · E 包裝/規格 · F 條碼 · G 數量 ·
// H 單位 · I 儲存 · J 低存量提示 · K 備註 · L 最後更新 · M 貨架狀態.
// Only A, C, D, E, H are read. The stock quantity (G) and storage (I)
// are deliberately NOT shown — they change constantly in the warehouse
// (Stephen's standing rule).
//
// Writes go ONLY to the 落貨單 Sheet, and only to the four editable
// cells of one existing row: F 落貨數量， H 備註， I 實收數量，
// J 送貨單號 (updateOrderRow). The stock Sheet is never written, and
// editing 落貨數量 here never touches any stock quantity — it only
// corrects this order's own record. The server (/api/sheets) refuses
// any write to the stock Sheet, and refuses every write from a
// read-only key, so the UI hiding the edit button is only the second
// layer of that rule.
//
// The 備註 cell (H) needs care: on many rows it holds an automatic
// formula — the 倉存冇呢隻 marker, which looks the code up in the
// stock Sheet and shows the marker only while the item is missing
// (one canonical formula shape, verified live on both tabs
// 2026-12-02). getOrder reads H twice — formatted (for display) and
// as FORMULA (notes_is_formula) — so the editor never presents
// 「倉存冇呢隻」 as editable text. On save: typed text is written as
// a static value (replacing the formula, as the user asked); an
// emptied note on a formula row restores the canonical formula for
// that row (as a real formulaValue, never as text) instead of
// blanking the cell; and a live formula cell is never overwritten
// with an empty string.
//
// A save writes ONLY the cells the user actually changed, and only
// after checking the live row still holds exactly what the editor
// showed (頁, 貨品編號, C 欄, F, H, I, J) — so a row that moved (rows
// inserted / deleted above it) or that someone else edited meanwhile
// is refused instead of being overwritten. Plain numbers in 落貨數量 /
// 實收數量 are written as numbers, so the Sheet's own sums count them.
// Every write is re-read and verified before the call returns.

import { a1, sheetsFor, type Tab } from "../../../shared/sheets";
import { t as tr } from "../../../shared/i18n";

// Every call — the 落貨單 Sheet AND the read-only stock-Sheet join — is
// made under the 落貨 permission (app "orderslip"), so a person with 落貨
// but not 倉庫 still gets names, and 落貨 閱讀 still can't write here.
const { batchGetValues, batchUpdate, getTabs, getValues } = sheetsFor("orderslip");

export const SPREADSHEET_ID = "DEMO_ORDERSLIP_SHEET_ID";
export const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/DEMO_ORDERSLIP_SHEET_ID/edit";
export const STOCK_SPREADSHEET_ID = "DEMO_WAREHOUSE_SHEET_ID";
export const STOCK_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/DEMO_WAREHOUSE_SHEET_ID/edit";
const STOCK_TAB = "Sheet1";
const READ_LIMIT = 500;
const STOCK_READ_LIMIT = 2000;

// 落貨單 columns actually read (the C/D/E/G name/packing/unit copies in
// the order Sheet are ignored — the stock Sheet is authoritative).
const ORDER_COL = {
  page: 0,
  stockCode: 1,
  descText: 2, // 中文名欄 — only used as the description of no-code rows
  orderQty: 5,
  unit: 6,
  notes: 7,
  receivedQty: 8,
  deliveryNo: 9,
} as const;

// 倉庫存貨 Sheet1 columns read for the join.
const STOCK_COL = {
  code: 0,
  nameEn: 2,
  nameZh: 3,
  packing: 4,
  unit: 7,
} as const;

export type ReceiveStatus = "pending" | "short" | "over" | "match" | "recorded";

export type OrderItem = {
  row_number: number;
  page: string;
  stock_code: string;
  name_zh: string;
  name_en: string;
  packing: string;
  order_qty: string;
  order_qty_num: number | null;
  unit: string;
  notes: string;
  notes_is_formula: boolean;
  /** The order Sheet's own C 欄 text, as-is (row identity check on save). */
  sheet_desc: string;
  received_qty: string;
  received_qty_num: number | null;
  delivery_no: string;
  receive_status: ReceiveStatus;
  not_in_stock: boolean;
  no_code: boolean;
  is_rmd: boolean;
  is_dragon_river: boolean;
};

type StockInfo = {
  name_en: string;
  name_zh: string;
  packing: string;
  unit: string;
};

function cellAt(row: string[] | undefined, idx: number): string {
  return (row?.[idx] ?? "").trim();
}

function numCell(row: string[] | undefined, idx: number): number | null {
  const raw = cellAt(row, idx);
  if (raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

const DATE_TAB = /^\d{4}-\d{2}-\d{2}$/;

/** Date tabs newest first, then any other tabs in Sheet order. */
function sortTabs(tabs: Tab[]): Tab[] {
  const dates = tabs.filter((t) => DATE_TAB.test(t.title)).sort((a, b) => (a.title < b.title ? 1 : -1));
  const others = tabs.filter((t) => !DATE_TAB.test(t.title));
  return [...dates, ...others];
}

/**
 * Builds the code → item-info map from the stock Sheet's Sheet1.
 * Codes are unique in the stock Sheet (Stephen's rule); if a duplicate
 * ever appears, the first row wins so the join stays deterministic.
 */
function parseStock(values: string[][]): Map<string, StockInfo> {
  const header = values[0] ?? [];
  const a1v = cellAt(header, STOCK_COL.code);
  const c1 = cellAt(header, STOCK_COL.nameEn);
  const d1 = cellAt(header, STOCK_COL.nameZh);
  if (a1v !== "貨品編號" || c1 !== "英文名" || d1 !== "中文名") {
    throw new Error(
      tr(
        `倉存 Sheet「${STOCK_TAB}」佈局唔啱：A1／C1／D1 而家係「${a1v || "（空白）"}／${c1 || "（空白）"}／${d1 || "（空白）"}」，唔係「貨品編號／英文名／中文名」 — 已停手，冇讀落去`,
        `The stock Sheet "${STOCK_TAB}" layout is wrong: A1/C1/D1 are now "${a1v || "(blank)"}/${c1 || "(blank)"}/${d1 || "(blank)"}", not "貨品編號/英文名/中文名" — nothing was read.`,
      ),
    );
  }
  const map = new Map<string, StockInfo>();
  values.forEach((row, i) => {
    if (i === 0) return;
    const code = cellAt(row, STOCK_COL.code);
    if (!code || map.has(code)) return;
    map.set(code, {
      name_en: cellAt(row, STOCK_COL.nameEn),
      name_zh: cellAt(row, STOCK_COL.nameZh),
      packing: cellAt(row, STOCK_COL.packing),
      unit: cellAt(row, STOCK_COL.unit),
    });
  });
  return map;
}

/**
 * The order Sheet's 備註 column historically carried two machine
 * markers — 倉存冇呢隻 (now computed live from the join) and
 * 手寫描述，冇編號 (visible from the row itself). Strip those parts so
 * only genuine notes (e.g. 單上寫 1cs) are displayed.
 */
function cleanNotes(raw: string): string {
  return raw
    .split(/[；;]/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part !== "" &&
        part !== "倉存冇呢隻" &&
        part !== "手寫描述，冇編號" &&
        // The marker formula saved as plain TEXT by an earlier version
        // (it showed the formula itself in the cell) — not a note
        // either; saving the row with an empty 備註 repairs it.
        !(part.startsWith("=") && part.includes("倉存冇呢隻")) &&
        // The 備註 marker is a Sheet formula now; before its
        // IMPORTRANGE access is granted it can surface as a bare
        // spreadsheet error string, which is not a note.
        !/^#(REF!|N\/A|VALUE!|ERROR!|DIV\/0!)/.test(part),
    )
    .join("；");
}

/**
 * The canonical 備註 auto-marker formula for one row, byte-identical
 * to the formula the Sheet itself carries (verified live on both
 * tabs, 2026-12-02 — every formula H cell in the Sheet is this shape
 * with its own row number). It shows 倉存冇呢隻 only while the row's
 * code cannot be found in the stock Sheet.
 */
function notesFormula(rowNumber: number): string {
  const b = `$B${rowNumber}`;
  const imp = `IMPORTRANGE("${STOCK_SPREADSHEET_ID}","Sheet1!$A:$H")`;
  return `=IF(${b}="","",IF(ISNA(IFERROR(VLOOKUP(TEXT(${b},"0"),${imp},1,FALSE),VLOOKUP(${b},${imp},1,FALSE))),"倉存冇呢隻",""))`;
}

/**
 * Compares a value just written against the formatted value read back:
 * equal when the strings match, or when both parse as the same number
 * (a number cell can read back as "34.2" for 34.20, or "2.00" for 2
 * under a number format).
 */
function cellValuesMatch(written: string, readBack: string): boolean {
  const w = written.trim();
  const r = readBack.trim();
  if (w === r) return true;
  if (w === "" || r === "") return false;
  const wn = Number(w);
  const rn = Number(r);
  return Number.isFinite(wn) && Number.isFinite(rn) && wn === rn;
}

type CellData = Record<string, unknown>;

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** F 落貨數量 / I 實收數量: a plain number goes in as a NUMBER cell (so
 *  the Sheet's sums count it); anything else (1cs, 2.5kg) as text,
 *  verbatim. Empty clears the cell. */
function qtyCell(v: string): CellData {
  const s = v.trim();
  if (s === "") return {};
  if (PLAIN_NUMBER.test(s)) return { userEnteredValue: { numberValue: Number(s) } };
  return { userEnteredValue: { stringValue: s } };
}

/** Text cell, stored as-is (never parsed). Empty clears the cell. */
function textCell(v: string): CellData {
  const s = v.trim();
  return s === "" ? {} : { userEnteredValue: { stringValue: s } };
}

/** A real formula cell — a stringValue starting with "=" would be
 *  stored as literal text, not as a formula. */
function formulaCell(f: string): CellData {
  return { userEnteredValue: { formulaValue: f } };
}

function setCell(sheetId: number, row1: number, col0: number, cell: CellData) {
  return {
    updateCells: {
      start: { sheetId, rowIndex: row1 - 1, columnIndex: col0 },
      rows: [{ values: [cell] }],
      fields: "userEnteredValue",
    },
  };
}

/** H is a live formula: the FORMULA view starts with "=" while the
 *  computed value does not (a TEXT cell that merely starts with "="
 *  reads the same in both views). */
function isLiveFormula(formulaView: string, formatted: string): boolean {
  return formulaView.startsWith("=") && !formatted.startsWith("=");
}

/** What the editor's 備註 field starts with for a row: empty for any
 *  formula-looking cell (the auto-marker is explained instead). */
function shownNotes(formulaView: string, formatted: string): string {
  return formulaView.startsWith("=") ? "" : cleanNotes(formatted);
}

/** RMD goods are the ones whose stock-Sheet 包裝/規格 mentions RMD. */
function isRmdPacking(packing: string): boolean {
  return packing.toUpperCase().includes("RMD");
}

/**
 * Dragon River （龍江） goods are the ones whose stock-Sheet name says
 * so: 中文名 contains 龍江 or 英文名 contains "Dragon River".
 */
function isDragonRiverName(nameZh: string, nameEn: string): boolean {
  return nameZh.includes("龍江") || /dragon\s*river/i.test(nameEn);
}

/**
 * Compares 實收數量 (I) against 落貨數量 (F). A blank received cell
 * means the goods have not arrived yet (pending / 未到貨). When both
 * sides parse as numbers: less is a short delivery (short / 送少咗),
 * more is over, equal is match. A received value that is not numeric
 * (e.g. "1cs") is "recorded" — shown verbatim, never judged.
 * RMD and Dragon River rows are never compared at all: their 落貨數量
 * is a case count while their 實收數量 is a weight in KG (RMD) or an
 * actual pack count （龍江）, so any non-blank received value is
 * simply "recorded".
 */
function receiveStatus(
  receivedQty: string,
  receivedNum: number | null,
  orderNum: number | null,
  noCompare: boolean,
): ReceiveStatus {
  if (receivedQty === "") return "pending";
  if (noCompare) return "recorded";
  if (receivedNum === null || orderNum === null) return "recorded";
  if (receivedNum < orderNum) return "short";
  if (receivedNum > orderNum) return "over";
  return "match";
}

function parseOrder(
  values: string[][],
  tab: string,
  stock: Map<string, StockInfo>,
  noteFormulas: string[][] = [],
): OrderItem[] {
  const header = values[0];
  const a1v = cellAt(header, ORDER_COL.page);
  const b1 = cellAt(header, ORDER_COL.stockCode);
  if (a1v !== "頁" || b1 !== "貨品編號") {
    throw new Error(
      tr(
        `Sheet「${tab}」佈局唔啱：A1／B1 而家係「${a1v || "（空白）"}／${b1 || "（空白）"}」，唔係「頁／貨品編號」 — 已停手，冇讀落去`,
        `The tab "${tab}" layout is wrong: A1/B1 are now "${a1v || "(blank)"}/${b1 || "(blank)"}", not "頁/貨品編號" — nothing was read.`,
      ),
    );
  }
  const out: OrderItem[] = [];
  values.forEach((row, i) => {
    if (i === 0) return;
    const stockCode = cellAt(row, ORDER_COL.stockCode);
    const orderQty = cellAt(row, ORDER_COL.orderQty);
    if (!stockCode && !orderQty) return;
    const notes = cleanNotes(cellAt(row, ORDER_COL.notes));
    const notesIsFormula = cellAt(noteFormulas[i] ?? [], 0).startsWith("=");
    const receivedQty = cellAt(row, ORDER_COL.receivedQty);
    const receivedNum = numCell(row, ORDER_COL.receivedQty);
    const orderNum = numCell(row, ORDER_COL.orderQty);
    const info = stockCode ? stock.get(stockCode) : undefined;
    const isRmd = isRmdPacking(info?.packing ?? "");
    const isDragonRiver = isDragonRiverName(info?.name_zh ?? "", info?.name_en ?? "");
    const received = {
      received_qty: receivedQty,
      received_qty_num: receivedNum,
      delivery_no: cellAt(row, ORDER_COL.deliveryNo),
      receive_status: receiveStatus(receivedQty, receivedNum, orderNum, isRmd || isDragonRiver),
    };
    if (!stockCode) {
      // Handwritten description row (no code): the 中文名欄 text is the
      // description itself; there is nothing to join against.
      out.push({
        row_number: i + 1,
        page: cellAt(row, ORDER_COL.page),
        stock_code: "",
        name_zh: cellAt(row, ORDER_COL.descText),
        name_en: "",
        packing: "",
        order_qty: orderQty,
        order_qty_num: orderNum,
        unit: cellAt(row, ORDER_COL.unit),
        notes,
        notes_is_formula: notesIsFormula,
        sheet_desc: cellAt(row, ORDER_COL.descText),
        ...received,
        not_in_stock: false,
        no_code: true,
        is_rmd: false,
        is_dragon_river: false,
      });
      return;
    }
    out.push({
      row_number: i + 1,
      page: cellAt(row, ORDER_COL.page),
      stock_code: stockCode,
      name_zh: info?.name_zh ?? "",
      name_en: info?.name_en ?? "",
      packing: info?.packing ?? "",
      order_qty: orderQty,
      order_qty_num: orderNum,
      unit: info?.unit || cellAt(row, ORDER_COL.unit),
      notes,
      notes_is_formula: notesIsFormula,
      sheet_desc: cellAt(row, ORDER_COL.descText),
      ...received,
      not_in_stock: !info,
      no_code: false,
      is_rmd: isRmd,
      is_dragon_river: isDragonRiver,
    });
  });
  return out;
}

// --- Read budget -------------------------------------------------------------
// Every Google read counts against the ONE service account's quota (60
// reads / minute, shared by all apps and the 鑰匙簿). 落貨 changes only
// every few days, so: no auto refresh (see App.tsx), the stock join map
// is kept for STOCK_CACHE_MS, and the tab title → sheetId map is kept
// until a tab goes missing. 重新載入 calls forgetCache() first, so a
// manual reload is always fully fresh.
const STOCK_CACHE_MS = 10 * 60_000;
let stockCache: { at: number; map: Map<string, StockInfo> } | null = null;
let tabIdCache: Map<string, number> | null = null;

export function forgetCache(): void {
  stockCache = null;
  tabIdCache = null;
}

async function stockMap(): Promise<Map<string, StockInfo>> {
  if (stockCache && Date.now() - stockCache.at < STOCK_CACHE_MS) return stockCache.map;
  const map = parseStock(await getValues(STOCK_SPREADSHEET_ID, a1(STOCK_TAB, `A1:H${STOCK_READ_LIMIT}`)));
  stockCache = { at: Date.now(), map };
  return map;
}

function rememberTabs(tabs: Tab[]): void {
  tabIdCache = new Map(tabs.map((t) => [t.title, t.sheetId]));
}

/** The tab's sheetId (for writes): from the cache, else one tabs read. */
async function sheetIdOf(tab: string): Promise<number | undefined> {
  if (!tabIdCache?.has(tab)) rememberTabs(await getTabs(SPREADSHEET_ID));
  return tabIdCache?.get(tab);
}

function noSuchTab(tab: string): Error {
  return new Error(
    tr(
      `Sheet 入面冇「${tab}」呢個 tab — 可能已經俾人改咗名或者刪咗，請重新載入再試`,
      `The Sheet has no tab "${tab}" — it may have been renamed or deleted. Please reload and try again.`,
    ),
  );
}

/** A read of one order tab: Google answers "Unable to parse range" when
 *  the tab is gone — turned into the friendly 冇呢個 tab message (and the
 *  tab cache dropped) instead of checking the tab list before each read. */
async function readOrderTab(tab: string, range: string, render?: "FORMULA"): Promise<string[][]> {
  try {
    return await getValues(SPREADSHEET_ID, a1(tab, range), render);
  } catch (e) {
    if (e instanceof Error && /unable to parse range/i.test(e.message)) {
      tabIdCache = null;
      throw noSuchTab(tab);
    }
    throw e;
  }
}

async function writeOrFail(requests: unknown[]): Promise<void> {
  try {
    await batchUpdate(SPREADSHEET_ID, requests);
  } catch (e) {
    tabIdCache = null; // a stale sheetId (tab re-made) fails here
    throw new Error(
      e instanceof Error && e.message
        ? tr(`寫唔到去 Google Sheet：${e.message}`, `Couldn't write to the Google Sheet: ${e.message}`)
        : tr("寫唔到去 Google Sheet，請檢查網絡再試。", "Couldn't write to the Google Sheet. Please check your connection and try again."),
    );
  }
}

export const api = {
  /** Order-day tabs, date tabs newest first, then any other tabs. */
  async listOrderTabs() {
    const raw = await getTabs(SPREADSHEET_ID);
    rememberTabs(raw);
    const tabs = sortTabs(raw);
    const titles = tabs.map((t) => t.title);
    return {
      tabs: titles.map((t) => ({ title: t, is_date: DATE_TAB.test(t) })),
      default_tab: titles[0] ?? "",
      sheet_url: SHEET_URL,
      stock_sheet_url: STOCK_SHEET_URL,
    };
  },

  /** One order-day tab, with each code joined live against the stock Sheet. */
  async getOrder(args: { tab: string }) {
    // 2 reads (3 when the stock map is older than STOCK_CACHE_MS).
    const [values, noteFormulas, stock] = await Promise.all([
      readOrderTab(args.tab, `A1:J${READ_LIMIT}`),
      readOrderTab(args.tab, `H1:H${READ_LIMIT}`, "FORMULA"),
      stockMap(),
    ]);
    const items = parseOrder(values, args.tab, stock, noteFormulas);
    const notInStock = items.filter((it) => it.not_in_stock).length;
    return {
      tab: args.tab,
      items,
      item_count: items.length,
      total_qty: items.reduce((sum, it) => sum + (it.order_qty_num ?? 0), 0),
      received_total_qty: items.reduce((sum, it) => sum + (it.received_qty_num ?? 0), 0),
      matched_count: items.length - notInStock,
      not_in_stock_count: notInStock,
      short_count: items.filter((it) => it.receive_status === "short").length,
      pending_count: items.filter((it) => it.receive_status === "pending").length,
      sheet_url: SHEET_URL,
      stock_sheet_url: STOCK_SHEET_URL,
    };
  },

  /**
   * 全部日子搵貨: every order-day (date) tab at once, so the app can answer
   * "which days did we order this item?". All date tabs are read with
   * values:batchGet — 1 tabs read + 1 read per 50 days (+1 when the stock
   * map is stale), never one read per day. Rows are joined against the
   * stock Sheet exactly like getOrder. A tab whose header is not
   * 頁／貨品編號 is skipped (and counted) instead of failing the search.
   * Read only — nothing is written.
   */
  async getAllOrders() {
    const raw = await getTabs(SPREADSHEET_ID);
    rememberTabs(raw);
    const dates = sortTabs(raw)
      .map((t) => t.title)
      .filter((t) => DATE_TAB.test(t));
    const [values, stock] = await Promise.all([
      dates.length > 0
        ? batchGetValues(SPREADSHEET_ID, dates.map((t) => a1(t, `A1:J${READ_LIMIT}`)))
        : Promise.resolve([] as string[][][]),
      stockMap(),
    ]);
    const rows: Array<{ tab: string; item: OrderItem }> = [];
    const skipped: string[] = [];
    dates.forEach((tab, i) => {
      let items: OrderItem[];
      try {
        items = parseOrder(values[i] ?? [], tab, stock);
      } catch {
        if ((values[i] ?? []).length > 0) skipped.push(tab);
        return;
      }
      for (const item of items) rows.push({ tab, item });
    });
    return { days: dates.length, rows, skipped };
  },

  /**
   * Edits one existing row of an order-day tab: 落貨數量 (F), 備註 (H),
   * 實收數量 (I) and 送貨單號 (J). `original` is what the editor showed
   * when editing started; the live row must still match it exactly
   * (頁, 貨品編號, C 欄 and all four editable cells), otherwise the
   * row has moved or been edited by someone else and nothing is
   * written. Only cells that differ from `original` are written, in
   * one batchUpdate, then the row is re-read and each written cell
   * verified. 備註 handling protects the automatic 倉存冇呢隻
   * formula: typed text is written as a static value; an empty note
   * with notes_restore_formula writes the canonical auto-marker
   * formula back (as a formula) unless the cell already holds one; a
   * live formula cell is never overwritten with an empty string. Only
   * the 落貨單 Sheet is written — stock quantities are never touched.
   * Quantities are kept as typed (1cs stays text 1cs; a plain number is
   * stored as a number); RMD rows keep their KG received values and
   * Dragon River rows their pack counts, with no conversion.
   */
  async updateOrderRow(args: {
    tab: string;
    row_number: number;
    stock_code: string;
    original: {
      page: string;
      sheet_desc: string;
      order_qty: string;
      notes: string;
      received_qty: string;
      delivery_no: string;
    };
    order_qty: string;
    notes: string;
    notes_restore_formula: boolean;
    received_qty: string;
    delivery_no: string;
  }) {
    const sheetId = await sheetIdOf(args.tab);
    if (sheetId === undefined) throw noSuchTab(args.tab);
    const found = { sheetId };
    const r = args.row_number;
    const rowRange = `A${r}:J${r}`;
    const [current, currentFormulas] = await Promise.all([
      readOrderTab(args.tab, rowRange),
      readOrderTab(args.tab, rowRange, "FORMULA"),
    ]);
    const row = current[0] ?? [];
    const liveCode = cellAt(row, ORDER_COL.stockCode);
    if (liveCode !== args.stock_code) {
      throw new Error(
        tr(
          `呢一行已經變咗（而家編號係「${liveCode || "（空白）"}」，唔係「${args.stock_code || "（冇編號）"}」）— 已停手冇寫，請重新載入再改。`,
          `This row has changed (its code is now "${liveCode || "(blank)"}", not "${args.stock_code || "(no code)"}") — nothing was written. Please reload and try again.`,
        ),
      );
    }
    const liveNotesFormula = cellAt(currentFormulas[0] ?? [], ORDER_COL.notes);
    const liveNotesText = cellAt(row, ORDER_COL.notes);
    const liveNotesIsFormula = isLiveFormula(liveNotesFormula, liveNotesText);

    // Same row, unchanged since the editor opened? The code alone is
    // not enough: no-code rows all have a blank code (an empty row
    // would match too), and one code can appear twice in a day.
    const o = args.original;
    const same =
      cellAt(row, ORDER_COL.page) === o.page.trim() &&
      cellAt(row, ORDER_COL.descText) === o.sheet_desc.trim() &&
      cellAt(row, ORDER_COL.orderQty) === o.order_qty.trim() &&
      cellAt(row, ORDER_COL.receivedQty) === o.received_qty.trim() &&
      cellAt(row, ORDER_COL.deliveryNo) === o.delivery_no.trim() &&
      shownNotes(liveNotesFormula, liveNotesText) === o.notes.trim();
    if (!same) {
      throw new Error(
        tr(
          "呢一行喺 Sheet 度已經變咗（有人改過，或者上面加咗／刪咗行）— 已停手冇寫，請重新載入再改。",
          "This row has changed in the Sheet (someone edited it, or rows were added / removed above it) — nothing was written. Please reload and try again.",
        ),
      );
    }

    const changed = (now: string, before: string) => now.trim() !== before.trim();
    const writeF = changed(args.order_qty, o.order_qty);
    const writeI = changed(args.received_qty, o.received_qty);
    const writeJ = changed(args.delivery_no, o.delivery_no);

    // Decide what lands in H 備註 — the formula is never destroyed
    // silently:
    // - typed text, changed → static value (an explicit user edit);
    // - empty + restore flag → the canonical auto-marker formula
    //   (skipped when the cell already holds a live formula; this also
    //   repairs a marker an earlier version saved as plain text);
    // - emptied otherwise → clear the cell (a live formula always
    //   shows as empty, so it never counts as "emptied");
    // - unchanged → leave the cell alone.
    const notes = args.notes.trim();
    let notesWrite: { formula: string } | { text: string } | null = null;
    if (notes !== "") {
      if (changed(notes, o.notes)) notesWrite = { text: notes };
    } else if (args.notes_restore_formula) {
      if (!liveNotesIsFormula) notesWrite = { formula: notesFormula(r) };
    } else if (changed(notes, o.notes)) {
      notesWrite = { text: "" };
    }

    const requests: unknown[] = [];
    if (writeF) requests.push(setCell(found.sheetId, r, ORDER_COL.orderQty, qtyCell(args.order_qty)));
    if (notesWrite) {
      requests.push(
        setCell(
          found.sheetId,
          r,
          ORDER_COL.notes,
          "formula" in notesWrite ? formulaCell(notesWrite.formula) : textCell(notesWrite.text),
        ),
      );
    }
    if (writeI) requests.push(setCell(found.sheetId, r, ORDER_COL.receivedQty, qtyCell(args.received_qty)));
    if (writeJ) requests.push(setCell(found.sheetId, r, ORDER_COL.deliveryNo, textCell(args.delivery_no)));

    let afterRow = row;
    let afterNotesFormula = liveNotesFormula;
    if (requests.length > 0) {
      await writeOrFail(requests);

      // Verify: re-read the row (formatted + formula view) and check
      // every cell that was written.
      const [after, afterFormulas] = await Promise.all([
        getValues(SPREADSHEET_ID, a1(args.tab, rowRange)),
        getValues(SPREADSHEET_ID, a1(args.tab, rowRange), "FORMULA"),
      ]);
      afterRow = after[0] ?? [];
      afterNotesFormula = cellAt(afterFormulas[0] ?? [], ORDER_COL.notes);
      const afterNotesIsFormula = isLiveFormula(afterNotesFormula, cellAt(afterRow, ORDER_COL.notes));
      const problems: string[] = [];
      if (writeF && !cellValuesMatch(args.order_qty, cellAt(afterRow, ORDER_COL.orderQty))) {
        problems.push(tr("落貨數量", "order quantity"));
      }
      if (notesWrite) {
        const ok =
          "formula" in notesWrite
            ? afterNotesIsFormula
            : !afterNotesIsFormula && cellValuesMatch(notesWrite.text, cellAt(afterRow, ORDER_COL.notes));
        if (!ok) problems.push(tr("備註", "notes"));
      } else if (liveNotesIsFormula && !afterNotesIsFormula) {
        problems.push(tr("備註", "notes"));
      }
      if (writeI && !cellValuesMatch(args.received_qty, cellAt(afterRow, ORDER_COL.receivedQty))) {
        problems.push(tr("實收數量", "received quantity"));
      }
      if (writeJ && !cellValuesMatch(args.delivery_no, cellAt(afterRow, ORDER_COL.deliveryNo))) {
        problems.push(tr("送貨單號", "delivery order number"));
      }
      if (problems.length > 0) {
        throw new Error(
          tr(
            `寫入之後核實唔到：${problems.join("、")}同啱啱寫入嘅唔一樣 — 請重新載入檢查 Sheet 再試。`,
            `Couldn't verify after writing: ${problems.join(", ")} doesn't match what was just written — please reload, check the Sheet and try again.`,
          ),
        );
      }
    }
    const afterNotesText = cellAt(afterRow, ORDER_COL.notes);
    return {
      ok: true as const,
      row_number: r,
      written: requests.length,
      order_qty: cellAt(afterRow, ORDER_COL.orderQty),
      notes: shownNotes(afterNotesFormula, afterNotesText),
      notes_is_formula: afterNotesFormula.startsWith("="),
      received_qty: cellAt(afterRow, ORDER_COL.receivedQty),
      delivery_no: cellAt(afterRow, ORDER_COL.deliveryNo),
    };
  },
};

export type OrderData = Awaited<ReturnType<typeof api.getOrder>>;
export type OrderItemType = OrderItem;
export type AllOrders = Awaited<ReturnType<typeof api.getAllOrders>>;
