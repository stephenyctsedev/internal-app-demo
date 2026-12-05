// Helper for the page-level tests: opens a built web page (api/_pages.js,
// `npm run build` first) in Chromium WITHOUT the server — /api/sheets is
// answered straight from mock.js's in-memory Sheets, with the same
// per-app rules as api/sheets.js (each app only its own Sheet(s), 閱讀 can't
// write) — and the <meta> access tags api/app.js would add.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const { chromium } = require("playwright");

const { PAGES } = await import("../../api/_pages.js");
const { withLevels, withLevel } = await import("../../api/app.js");
const { APPS } = await import("../../api/_lib.js");

export const WH = "DEMO_WAREHOUSE_SHEET_ID";
export const OS = "DEMO_ORDERSLIP_SHEET_ID";
export const GB = "DEMO_GROUPBUY_SHEET_ID";

/** A fresh copy of mock.js's Sheets (window.__ss) + a tool caller. */
export async function mockSheets() {
  const win = {};
  vm.runInNewContext(readFileSync(new URL("mock.js", import.meta.url), "utf8"), { window: win, setTimeout });
  win.__lat = 1;
  const mcp = await win.claude.use("mcp");
  const calls = []; // {app, tool, spreadsheetId}
  const tool = async (app, t, input, levels) => {
    calls.push({ app, tool: t, spreadsheetId: input?.spreadsheetId });
    const a = APPS[app];
    const level = levels[app];
    if (!a || !level) return [401, { error: { code: "bad_key", message: "bad key" } }];
    const target = input?.spreadsheetId;
    if (t === "update_spreadsheet") {
      if (target !== a.spreadsheetId) return [403, { error: { code: "tool_error", message: "spreadsheet not allowed for this app" } }];
      if (level !== "write") return [403, { error: { code: "read_only", message: "你只有閱讀權限，改唔到 Sheet。要改嘢請搵管理員。" } }];
    } else if (target !== a.spreadsheetId && target !== a.joinSpreadsheetId) {
      return [403, { error: { code: "tool_error", message: "spreadsheet not allowed for this app" } }];
    }
    if (t === "batch_get_values") {
      const out = [];
      for (const range of input.ranges) out.push((await mcp.callTool("Google Sheets", "get_values", { spreadsheetId: target, range })).payload);
      return [200, { valueRanges: out }];
    }
    const r = await mcp.callTool("Google Sheets", t, input);
    return [200, r.payload?.content ?? r.payload];
  };
  return { win, ss: win.__ss, calls, tool };
}

/**
 * Opens the 倉庫 page as `levels` ({stock, orderslip}: "read"|"write"|null)
 * at `query` (e.g. "?app=orderslip&key=k"). Returns {page, sheets, errs}.
 */
export async function openPage(browser, { levels, query = "?app=stock&key=k", hash = "", viewport = { width: 390, height: 844 }, colorScheme = "light", lang, page: pageName = "stock", sheets } = {}) {
  sheets ??= await mockSheets();
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 1 });
  if (lang) await ctx.addInitScript((l) => localStorage.setItem("lang", l), lang);
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  const html = pageName === "stock" ? withLevels(PAGES.stock, ["stock", "orderslip"], levels) : withLevel(PAGES[pageName], levels[pageName]);
  await page.route("http://wh.test/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    if (url.pathname === "/api/sheets") {
      const b = JSON.parse(req.postData() ?? "{}");
      let status, body;
      try {
        [status, body] = await sheets.tool(b.app, b.tool, b.input, levels);
      } catch (e) {
        [status, body] = [400, { error: { code: "tool_error", message: String(e?.message ?? e) } }];
      }
      return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    }
    if (/^\/(icons|vendor)\//.test(url.pathname)) {
      try {
        const buf = readFileSync(new URL(`../../public${url.pathname}`, import.meta.url));
        const type = url.pathname.endsWith(".svg") ? "image/svg+xml" : url.pathname.endsWith(".js") ? "text/javascript" : "application/octet-stream";
        return route.fulfill({ status: 200, contentType: type, body: buf });
      } catch {
        return route.fulfill({ status: 404, body: "" });
      }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(`http://wh.test/${query}${hash}`);
  return { page, ctx, sheets, errs };
}
