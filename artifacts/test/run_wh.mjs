// 倉庫存貨 page tests (Node + Playwright, mock.js Sheets, no Google).
//   cd artifacts && node build.mjs warehouse "倉庫存貨" && cd .. && npm run build
//   node artifacts/test/run_wh.mjs
// Part A — the claude.ai artifact build (dist/warehouse.html): every 存貨 /
//   出入記錄 write lands in the right cells (was run_wh.py / run_wh2.py),
//   and the artifact has no 落貨 section (落貨 is web only).
// Part B — the web build (api/_pages.js PAGES.stock), the merged app:
//   存貨 / 出入記錄 / 落貨 sections per 倉庫 and 落貨 permission (each
//   閱讀／寫入／none), every Sheets call made under the right app, sections
//   mounted only when opened, state kept across switches, #hash / ?app=.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { chromium, openPage, WH, OS } from "./web_page.mjs";

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${ok ? "" : extra}`);
  if (!ok) failed++;
};
const SHOTS = process.env.SHOTS; // folder for screenshots, optional
const shot = async (page, name, full = false) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });

const browser = await chromium.launch();

// --- Part A: claude.ai artifact build -------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 430, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await page.addInitScript({ content: readFileSync(new URL("mock.js", import.meta.url), "utf8") });
  await page.goto("file://" + fileURLToPath(new URL("../dist/warehouse.html", import.meta.url)));
  await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
  await page.waitForTimeout(400);
  const grid = (i) => page.evaluate(([w, i]) => window.__ss[w].tabs[i].grid, [WH, i]);
  const tabs = await page.locator("nav button[role=tab]").allInnerTexts();
  check("artifact: tabs 存貨 + 出入記錄 only (落貨 is web only)", tabs.length === 2 && tabs[0].includes("存貨") && tabs[1].includes("出入記錄"), JSON.stringify(tabs));
  check("artifact: no 落貨 button on the item cards", (await page.locator("[data-testid=item-list] button[aria-label$='落貨記錄']").count()) === 0);
  check("artifact: overview + Sheet status shown", (await page.innerText('section[aria-label="存量概覽"]')).includes("總品項") &&
    (await page.innerText('section[aria-label="Google Sheet 直連"]')).includes("已連接"));
  check("artifact: status chips carry counts (低存量 2 · 補貨架 1 · 待補編號 1)",
    (await page.innerText('[aria-label="狀態篩選：低存量"]')).includes("2") && (await page.innerText('[aria-label="狀態篩選：補貨架"]')).includes("1") &&
    (await page.innerText('[aria-label="狀態篩選：待補編號"]')).includes("1"));

  // ＋1 on the chicken: G 5 → 6, one in-movement, status rows updated in place
  await page.click('button[aria-label="增加 永達 嘉美雞 存量"]');
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[1][6] === "6", WH, { timeout: 5000 });
  let mv = (await grid(1)).at(-1);
  check("＋1 → 數量 6, 出入記錄 +1 in", mv[2] === "1212965" && mv[4] === "1" && mv[5] === "in", JSON.stringify(mv));
  check("Space 更新狀態: only the two live rows, handover row kept", (await grid(2))[1][1] === "手寫" && (await grid(2))[2][1] !== "old");
  // 補貨架: status only
  const movN = (await grid(1)).length;
  await page.click('button[aria-label^="標記 永達 嘉美雞 補貨架"]');
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[1][12] === "補貨架", WH, { timeout: 5000 });
  check("補貨架 → M only, quantity / log untouched", (await grid(0))[1][6] === "6" && (await grid(1)).length === movN);
  // 已補好 −1
  await page.click('button[aria-label^="標記 永達 嘉美雞 已補好，同時存量減"]');
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[1][12] === "", WH, { timeout: 5000 });
  mv = (await grid(1)).at(-1);
  check("已補好 −1 → M cleared, 數量 5, out row 補貨架", (await grid(0))[1][6] === "5" && mv[4] === "-1" && mv[5] === "out" && mv[6] === "補貨架", JSON.stringify(mv));
  // type a quantity
  const inp = page.locator('input[aria-label^="第一家 春卷皮 目前存量"]');
  await inp.fill("9");
  await inp.press("Enter");
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[3][6] === "9", WH, { timeout: 5000 });
  mv = (await grid(1)).at(-1);
  check("typed 9 → 數量 9, adjust +5", mv[4] === "5" && mv[5] === "adjust", JSON.stringify(mv));
  // 入貨 dialog
  await page.click('li:has-text("26-30去腸有尾白蝦肉") >> button:has-text("入貨")');
  await page.fill("#bulk-amount", "2.5");
  await page.fill("#bulk-note", "貨單 #1");
  await page.click('form button[type=submit]');
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[2][6] === "10.5", WH, { timeout: 5000 });
  check("入貨 2.5 with note", (await grid(1)).at(-1)[6] === "貨單 #1");
  // add an item: no code → TMP-002
  await page.click("text=＋ 新增貨品");
  await page.fill("#f-name-zh", "測試貨");
  await page.fill("#f-name-en", "Test");
  await page.fill("#f-barcode", "0123456789");
  await page.fill("#f-qty", "3");
  await page.click("button[type=submit]");
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid.some((r) => r[3] === "測試貨"), WH, { timeout: 5000 });
  let row = (await grid(0)).find((r) => r[3] === "測試貨");
  check("add → TMP-002, barcode kept as text, opening movement", row[0] === "TMP-002" && row[5] === "0123456789" && row[6] === "3" &&
    (await grid(1)).at(-1)[5] === "initial", JSON.stringify(row));
  // edit: give it a real code + note
  await page.click('button[aria-label="編輯 測試貨"]');
  await page.fill("#f-stock-code", "1234567");
  await page.fill("#f-notes", "改咗備註");
  await page.click("button[type=submit]");
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid.some((r) => r[0] === "1234567"), WH, { timeout: 5000 });
  row = (await grid(0)).find((r) => r[0] === "1234567");
  check("edit → code 1234567, note saved", row[3] === "測試貨" && row[10] === "改咗備註", JSON.stringify(row));
  // multi-select: the phone tab bar gives way to the bulk bar
  await page.getByRole("button", { name: "多選", exact: true }).click();
  {
    const ok = await page.locator('[aria-label="批量操作列"]').waitFor({ timeout: 3000 }).then(() => page.locator("header nav").waitFor({ state: "hidden", timeout: 3000 })).then(() => true, () => false);
    check("select mode: bulk bar shown, tab bar hidden on a phone", ok);
  }
  await page.locator("[data-testid=item-list] input[type=checkbox]").nth(0).check();
  await page.locator("[data-testid=item-list] input[type=checkbox]").nth(1).check();
  await page.getByRole("button", { name: "批量操作", exact: true }).click();
  await page.selectOption("#bulk-storage", "frozen_2f");
  await page.click('section[aria-label="批量改儲存位置"] >> text=套用');
  await page.waitForFunction((w) => window.__ss[w].tabs[0].grid[1][8] === "冷凍 2F" && window.__ss[w].tabs[0].grid[2][8] === "冷凍 2F", WH, { timeout: 5000 });
  check("bulk storage → 2 rows 冷凍 2F, others untouched, select mode closed", (await grid(0))[3][8] === "冷凍 2F" && (await grid(0))[4][8] === "unclassified" &&
    (await page.locator("header nav").isVisible()));
  // search boxes (was run_wh2.py)
  const count = () => page.locator("[data-testid=item-list] > li").count();
  await page.fill("#search-code", "1032");
  check("code box 1032 → 1", (await count()) === 1);
  await page.fill("#search-code", "");
  await page.fill("#search", "8888003");
  check("right box finds barcode → 1", (await count()) === 1);
  await page.fill("#search", "1212965");
  check("right box ignores the Key → 0", (await page.locator("[data-testid=item-list]").count()) === 0);
  await page.fill("#search", "");
  await page.fill("#search-code", "tmp");
  check("code box is digits only", (await page.inputValue("#search-code")) === "");
  await page.fill("#search", "春卷");
  check("name 春卷 → 1", (await count()) === 1);
  await page.fill("#search", "");
  // filters
  await page.click('[aria-label="位置篩選：冷凍 2F"]');
  await page.click('[aria-label="狀態篩選：低存量"]');
  check("位置 + 狀態 combine", (await page.innerText("main")).includes("冷凍 2F + 低存量"));
  await page.getByRole("button", { name: "清除篩選", exact: true }).click();
  // item log dialog + edit inside it
  await page.click('button[aria-label^="打開 永達 嘉美雞"]');
  await page.waitForSelector("div[role=dialog] >> text=筆", { timeout: 5000 });
  check("item log dialog lists the chicken's records", (await page.innerText("div[role=dialog]")).includes("期初"));
  await page.locator("div[role=dialog] button:has-text('編輯')").first().click();
  await page.fill("#mv-amount", "2");
  await page.click("form button[type=submit]");
  await page.waitForSelector("#mv-amount", { state: "detached", timeout: 5000 });
  await page.click('button[aria-label="關閉"]');
  // 出入記錄 tab: edit a record → stock follows the difference
  await page.click('nav button[role=tab]:has-text("出入記錄")');
  await page.waitForSelector('section[aria-label="出入記錄"] li', { timeout: 5000 });
  const qBefore = Number((await grid(0)).find((r) => r[0] === "1349040")[6]);
  await page.locator('section[aria-label="出入記錄"] li', { hasText: "貨單 #1" }).locator("button:has-text('編輯')").click();
  await page.fill("#mv-amount", "3.5");
  await page.click("form button[type=submit]");
  await page.waitForFunction(([w, q]) => Number(window.__ss[w].tabs[0].grid.find((r) => r[0] === "1349040")[6]) === q + 1, [WH, qBefore], { timeout: 5000 });
  check("log edit 2.5 → 3.5: stock +1", true);
  await shot(page, "artifact-log");
  // back to 存貨: search state kept; delete the test item
  await page.click('nav button[role=tab]:has-text("存貨")');
  await page.click('button[aria-label="編輯 測試貨"]');
  await page.click("text=刪除呢項貨品");
  await page.click("text=確定刪除");
  await page.waitForFunction((w) => !window.__ss[w].tabs[0].grid.some((r) => r[0] === "1234567"), WH, { timeout: 5000 });
  check("delete item → row gone, 貨品總數 4", (await grid(2))[3][1] === "4", JSON.stringify((await grid(2))[3]));
  await shot(page, "artifact-stock", true);
  check("artifact: no page errors", errs.length === 0, JSON.stringify(errs));
  await ctx.close();
}

// --- Part B: web build, 倉庫 + 落貨 in one app --------------------------------------
const appsUsed = (sheets) => [...new Set(sheets.calls.map((c) => `${c.app}:${c.spreadsheetId === WH ? "WH" : c.spreadsheetId === OS ? "OS" : c.spreadsheetId}`))].sort();
const tabNames = async (page) => (await page.locator("header nav button[role=tab]").allInnerTexts()).map((s) => s.trim());

{
  // 倉庫 寫入 + 落貨 寫入
  const { page, sheets, errs } = await openPage(browser, { levels: { stock: "write", orderslip: "write" } });
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  check("web: three sections 存貨 / 出入記錄 / 落貨", JSON.stringify(await tabNames(page)) === JSON.stringify(["存貨", "出入記錄", "落貨"]), JSON.stringify(await tabNames(page)));
  check("web: opens on 存貨; 落貨 not loaded until opened (no 落貨單 reads)", (await page.locator("#panel-orders").count()) === 0 &&
    JSON.stringify(appsUsed(sheets)) === JSON.stringify(["stock:WH"]), JSON.stringify(appsUsed(sheets)));
  await page.fill("#search", "春卷");
  await page.click('nav button[role=tab]:has-text("落貨")');
  await page.waitForSelector("#panel-orders >> text=肉卷盒9x9", { timeout: 10000 });
  check("web: 落貨 reads go under app orderslip (own Sheet + stock join)", JSON.stringify(appsUsed(sheets)) === JSON.stringify(["orderslip:OS", "orderslip:WH", "stock:WH"]), JSON.stringify(appsUsed(sheets)));
  check("web: URL hash follows the section", (await page.evaluate(() => location.hash)) === "#orders");
  check("web: 存貨 kept mounted but hidden", (await page.locator("#panel-stock").count()) === 1 && !(await page.locator("#panel-stock").isVisible()));
  const body = await page.innerText("#panel-orders");
  check("web 落貨: joined names, totals, chips, no-code row", body.includes("7's") && body.includes("落貨總數") && body.includes("實收總數") &&
    body.includes("倉存冇呢隻") && body.includes("送少咗") && body.includes("未到貨") && body.includes("肉卷盒9x9"), body.slice(0, 300));
  check("web 落貨: 寫入 → 4 編輯 buttons, no 只可閱讀", (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 4 && (await page.locator("text=只可閱讀").count()) === 0);
  check("web 落貨: filter chips carry counts", (await page.innerText('#panel-orders [role=group] button:has-text("未到貨")')).includes("3"));
  await page.click('#panel-orders [role=group] button:has-text("送少咗")');
  check("web 落貨: 送少咗 filter → 1 row", (await page.locator("#panel-orders [data-testid=order-page] li").count()) === 1);
  await page.click('#panel-orders [role=group] button:has-text("全部")');
  // ‹ older / newer › and the date picker
  check("web 落貨: newest day first, › disabled", (await page.innerText("#panel-orders h2")).includes("2026-12-02") && (await page.isDisabled('[aria-label="下一日（較新）"]')));
  await page.click('[aria-label="上一日（較舊）"]');
  await page.waitForSelector("#panel-orders >> text=#99301", { timeout: 5000 });
  check("web 落貨: ‹ → 2026-11-30", (await page.innerText("#panel-orders h2")).includes("2026-11-30") && (await page.isDisabled('[aria-label="上一日（較舊）"]')));
  await page.selectOption("#order-date", "2026-12-02");
  await page.waitForSelector("#panel-orders >> text=肉卷盒9x9", { timeout: 5000 });
  check("web 落貨: date picker → 2026-12-02", (await page.innerText("#panel-orders h2")).includes("2026-12-02"));
  await shot(page, "web-orders", true);
  // 全部日子搵貨
  await page.click('#panel-orders button[role=tab]:has-text("全部日子搵貨")');
  await page.waitForSelector("text=已讀 2 日", { timeout: 5000 });
  await page.fill('#panel-orders input[type=search]', "嘉美雞");
  await page.locator("[data-testid=global-group]").first().waitFor({ timeout: 5000 });
  check("web 落貨: 全部日子搵貨 groups by item", (await page.locator("[data-testid=global-group]").count()) === 1 && (await page.innerText("[data-testid=global-group]")).includes("2 日落過"));
  await page.locator("[data-testid=global-group] button", { hasText: "2026-11-30" }).click();
  await page.waitForSelector("#panel-orders h2:has-text('2026-11-30')", { timeout: 5000 });
  check("web 落貨: tap a day → that day, search pre-filled", (await page.inputValue('#panel-orders input[type=search]')) === "1212965");
  // back to 存貨: its search is still there
  await page.click('nav button[role=tab]:has-text("存貨")');
  check("web: back on 存貨 the search text survived", (await page.inputValue("#search")) === "春卷" && (await page.locator("[data-testid=item-list] > li").count()) === 1);
  await page.fill("#search", "");
  await shot(page, "web-stock", true);
  // reload keeps the section via the hash
  await page.click('nav button[role=tab]:has-text("出入記錄")');
  await page.reload();
  await page.waitForSelector('section[aria-label="出入記錄"] li', { timeout: 10000 });
  check("web: reload stays on 出入記錄 (#log)", (await page.getAttribute('nav button[role=tab]:has-text("出入記錄")', "aria-selected")) === "true");
  // header 重新載入 re-reads only the section on screen
  const n0 = sheets.calls.length;
  await page.click('header button[aria-label="重新載入"]');
  await page.waitForTimeout(500);
  const re = sheets.calls.slice(n0);
  check("web: 重新載入 on 出入記錄 re-reads 倉庫 only", re.length > 0 && re.every((c) => c.app === "stock"), JSON.stringify(re));
  // English
  await page.click('button[aria-label="Switch to English"]');
  check("web: English tab labels", JSON.stringify(await tabNames(page)) === JSON.stringify(["Stock", "Stock log", "Order slips"]), JSON.stringify(await tabNames(page)));
  await page.click('button[aria-label="切換至中文"]');
  check("web (寫入/寫入): no page errors", errs.filter((e) => !e.includes("404")).length === 0, JSON.stringify(errs));
  await page.context().close();
}
{
  // 存貨 card → 落貨 button: that item's order days (落貨 閱讀 is enough);
  // tap a day → the 落貨 section on that day, code in the search.
  const { page, sheets, errs } = await openPage(browser, { levels: { stock: "write", orderslip: "read" } });
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  check("web: every item card with a code has a 落貨 button", (await page.locator("[data-testid=item-list] button[aria-label$='落貨記錄']").count()) === 4);
  const n0 = sheets.calls.length;
  await page.click('button[aria-label="永達 嘉美雞 落貨記錄"]');
  const box = page.locator("div[role=dialog] [data-testid=item-orders]");
  await box.waitFor({ timeout: 10000 });
  let txt = (await box.innerText()).replace(/\s+/g, " ");
  check("web card 落貨: 2 days, newest first, total 3, 未到貨 once, DO shown", txt.includes("2 日落過") && /合共 3 Case/.test(txt) && txt.includes("未到貨 1 次") &&
    txt.indexOf("2026-12-02") < txt.indexOf("2026-11-30") && txt.includes("#99301") && (await box.locator("li").count()) === 2, txt);
  check("web card 落貨: dialog shows the item (name, code, stock)", (await page.innerText("div[role=dialog]")).includes("落貨記錄 · 永達 嘉美雞") &&
    (await page.innerText("div[role=dialog]")).includes("編號 Key 1212965"));
  const read1 = sheets.calls.slice(n0);
  check("web card 落貨: one batched read of every day, all under orderslip, nothing written",
    read1.filter((c) => c.tool === "batch_get_values").length === 1 && read1.every((c) => c.app === "orderslip" && c.tool !== "update_spreadsheet"), JSON.stringify(read1));
  await shot(page, "web-card-orders");
  await page.click('div[role=dialog] button[aria-label="關閉"]');
  // another item: data already cached, no new read
  const n1 = sheets.calls.length;
  await page.click('button[aria-label="26-30去腸有尾白蝦肉 落貨記錄"]');
  await box.waitFor({ timeout: 5000 });
  txt = (await box.innerText()).replace(/\s+/g, " ");
  check("web card 落貨: shrimp → 1 day, 送少咗 once, no new Sheet read", txt.includes("1 日落過") && txt.includes("送少咗 1 次") && txt.includes("#99313") &&
    sheets.calls.length === n1, txt);
  await page.click('div[role=dialog] button[aria-label="關閉"]');
  await page.click('button[aria-label="第一家 春卷皮 落貨記錄"]');
  await page.waitForSelector("div[role=dialog] >> text=2 日嘅落貨單入面都冇呢隻貨", { timeout: 5000 });
  check("web card 落貨: never ordered → says so", true);
  await page.click('div[role=dialog] button[aria-label="關閉"]');
  // tap a day → 落貨 section on that day
  await page.click('button[aria-label="永達 嘉美雞 落貨記錄"]');
  await box.waitFor({ timeout: 5000 });
  await page.click('div[role=dialog] button[aria-label="去 2026-11-30 嘅落貨單"]');
  await page.waitForSelector("#panel-orders h2:has-text('2026-11-30')", { timeout: 10000 });
  check("web card 落貨: tap a day → 落貨 tab on that day, code searched, dialog closed",
    (await page.getAttribute('nav button[role=tab]:has-text("落貨")', "aria-selected")) === "true" && (await page.evaluate(() => location.hash)) === "#orders" &&
    (await page.inputValue("#panel-orders input[type=search]")) === "1212965" && (await page.locator("div[role=dialog]").count()) === 0 &&
    (await page.locator("#panel-orders [data-testid=order-page] li").count()) === 1);
  // and again from 存貨 with 落貨 already open: a second jump works too
  await page.click('nav button[role=tab]:has-text("存貨")');
  await page.click('button[aria-label="26-30去腸有尾白蝦肉 落貨記錄"]');
  await box.waitFor({ timeout: 5000 });
  await page.click('div[role=dialog] button[aria-label="去 2026-12-02 嘅落貨單"]');
  await page.waitForSelector("#panel-orders h2:has-text('2026-12-02')", { timeout: 10000 });
  check("web card 落貨: second jump → 2026-12-02, shrimp code searched", (await page.inputValue("#panel-orders input[type=search]")) === "1349040" &&
    (await page.locator("#panel-orders [data-testid=order-page] li").count()) === 1);
  check("web card 落貨: no page errors", errs.filter((e) => !e.includes("404")).length === 0, JSON.stringify(errs));
  await page.context().close();
}
{
  // old 落貨 links / home-screen icons: ?app=orderslip opens on 落貨
  const { page, sheets } = await openPage(browser, { levels: { stock: "write", orderslip: "write" }, query: "?app=orderslip&key=k" });
  await page.waitForSelector("#panel-orders >> text=肉卷盒9x9", { timeout: 10000 });
  check("web: ?app=orderslip opens on 落貨, 存貨 not loaded", (await page.getAttribute('nav button[role=tab]:has-text("落貨")', "aria-selected")) === "true" &&
    (await page.locator("#panel-stock").count()) === 0 && sheets.calls.every((c) => c.app === "orderslip"), JSON.stringify(appsUsed(sheets)));
  await page.context().close();
}
{
  // 落貨 only (no 倉庫): one section, no tab bar, never a 倉庫 call
  const { page, sheets, errs } = await openPage(browser, { levels: { stock: null, orderslip: "write" }, query: "?app=stock&key=k" });
  await page.waitForSelector("#panel-orders >> text=永達 嘉美雞", { timeout: 10000 });
  await page.waitForTimeout(300);
  check("web 落貨 only: no tab bar, no 存貨, names still joined", (await page.locator("header nav").count()) === 0 &&
    (await page.locator("#panel-stock").count()) === 0 && (await page.innerText("#panel-orders")).includes("Wingtat"));
  check("web 落貨 only: every call under orderslip", sheets.calls.every((c) => c.app === "orderslip"), JSON.stringify(appsUsed(sheets)));
  check("web 落貨 only: no page errors", errs.filter((e) => !e.includes("404")).length === 0, JSON.stringify(errs));
  await page.context().close();
}
{
  // 倉庫 only (no 落貨): no 落貨 section even with ?app=orderslip
  const { page, sheets } = await openPage(browser, { levels: { stock: "write", orderslip: null }, query: "?app=orderslip&key=k" });
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  check("web 倉庫 only: 存貨 + 出入記錄, no 落貨", JSON.stringify(await tabNames(page)) === JSON.stringify(["存貨", "出入記錄"]) && sheets.calls.every((c) => c.app === "stock"));
  check("web 倉庫 only: no 落貨 button on the cards", (await page.locator("[data-testid=item-list] button[aria-label$='落貨記錄']").count()) === 0);
  await page.context().close();
}
{
  // 倉庫 閱讀 + 落貨 寫入: each section follows its own level
  const { page, sheets } = await openPage(browser, { levels: { stock: "read", orderslip: "write" }, viewport: { width: 1200, height: 900 } });
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  const noEdit = await page.evaluate(() =>
    ["新增貨品", "多選", "入貨", "出貨", "補貨架", "已補好", "編輯"].filter((w) =>
      [...document.querySelectorAll("#panel-stock button:not([aria-label*='篩選'])")].some((b) => b.textContent.trim().replace(/^＋\s*/, "") === w),
    ),
  );
  check("web 倉庫 閱讀: 只可閱讀 in the header; no write buttons; no quantity input",
    (await page.locator("header >> text=只可閱讀").count()) === 1 && noEdit.length === 0 && (await page.locator("#panel-stock input[type=number]").count()) === 0, JSON.stringify(noEdit));
  await page.click('nav button[role=tab]:has-text("落貨")');
  await page.waitForSelector("#panel-orders >> text=肉卷盒9x9", { timeout: 10000 });
  check("web 落貨 寫入 beside 倉庫 閱讀: 編輯 shown, no 只可閱讀", (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 4 && (await page.locator("text=只可閱讀").count()) === 0);
  check("web: tabs sit under the title on a wide screen", (await page.locator("header nav").evaluate((n) => getComputedStyle(n).position)) === "static");
  await shot(page, "web-desktop-orders");
  // a 閱讀 person's write is refused by the server too
  const r = await page.evaluate(async (WH) => (await fetch("/api/sheets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: "stock", tool: "update_spreadsheet", input: { spreadsheetId: WH, requests: [{ deleteDimension: { range: { sheetId: 0, dimension: "ROWS", startIndex: 1, endIndex: 2 } } }] } }) })).status, WH);
  check("web 倉庫 閱讀: a write is refused (403)", r === 403 && sheets.ss[WH].tabs[0].grid.length === 5);
  await page.context().close();
}
{
  // 倉庫 寫入 + 落貨 閱讀
  const { page } = await openPage(browser, { levels: { stock: "write", orderslip: "read" }, query: "?app=orderslip&key=k", colorScheme: "dark" });
  await page.waitForSelector("#panel-orders >> text=肉卷盒9x9", { timeout: 10000 });
  check("web 落貨 閱讀: 只可閱讀, no 編輯", (await page.locator("header >> text=只可閱讀").count()) === 1 && (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 0);
  await shot(page, "web-orders-dark", true);
  await page.click('nav button[role=tab]:has-text("存貨")');
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  check("web 倉庫 寫入 beside 落貨 閱讀: editing buttons, no 只可閱讀", (await page.locator("text=＋ 新增貨品").count()) === 1 && (await page.locator("text=只可閱讀").count()) === 0);
  await page.context().close();
}

await browser.close();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
