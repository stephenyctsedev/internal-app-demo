// End-to-end test of the Vercel web build without Google: run `npm run build`
// at the repo root first, then `node artifacts/test/web_e2e.mjs`.
// Starts dev-server.mjs with the real /api handlers, but globalThis.fetch is
// stubbed so oauth2/sheets.googleapis.com are answered from mock.js's
// in-memory sheets (plus an empty 鑰匙簿) and api.resend.com is caught.
// Chromium's virtual authenticator plays Face ID. Covers: the dead-page gate,
// invite → device passkey → owner ticks person + device → all three apps work;
// 落貨記錄 (orderslip): its own Sheet plus a read-only join to the stock
// Sheet, 閱讀 vs 寫入 per app, and the 落貨 column at the end of 鑰匙 / 邀請;
// the same link on another device (blocked, owner emailed); a synced passkey
// in another cookie jar (home-screen app) unlocking without a new device;
// revoking devices / people / invites; 閱讀 (read only) vs 寫入 per app,
// enforced by /api/sheets; old ☐ cells upgraded to the 閱讀／寫入 dropdown;
// the owner's 管理 page (/?admin=…): pick apps → invite link, 1-use /
// expiring links, stopping links, old fixed 設定 codes still honoured; its
// 批准 tab: 閱讀／寫入 per app, approve / disable / delete devices and people;
// 免 Passkey (鑰匙 H): that person's key alone opens their apps on any device.
import { readFileSync } from "node:fs";
import { generateKeyPairSync, createVerify } from "node:crypto";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

// --- fake env ---------------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ACCESS = "access-sheet-test-id";
process.env.ACCESS_SHEET_ID = ACCESS;
process.env.NOTIFY_EMAIL = "owner@example.com";
process.env.RESEND_API_KEY = "re_test";
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: "bot@test.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
});

// --- fake Google, backed by mock.js -----------------------------------------
const win = {};
vm.runInNewContext(readFileSync(new URL("mock.js", import.meta.url), "utf8"), { window: win, setTimeout });
win.__lat = 5;
win.__ss[ACCESS] = { tabs: [{ sheetId: 0, title: "工作表1", grid: [] }] }; // fresh, empty 鑰匙簿
const emails = [];
let emailDown = false;
let rateLimited = false;
const mcp = await win.claude.use("mcp");
const tool = async (t, input) => (await mcp.callTool("Google Sheets", t, input)).payload;
const calls = [];
const accessWrites = []; // batchUpdate bodies sent to the 鑰匙簿
const osWrites = []; // batchUpdate bodies sent to the 落貨單 Sheet
const realFetch = globalThis.fetch;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.host === "oauth2.googleapis.com") {
    const jwt = new URLSearchParams(String(init.body)).get("assertion").split(".");
    const ok = createVerify("RSA-SHA256").update(jwt[0] + "." + jwt[1]).verify(publicKey, jwt[2], "base64url");
    return ok ? json(200, { access_token: "tok", expires_in: 3600 }) : json(400, { error: "invalid_grant" });
  }
  if (u.host === "api.resend.com") {
    const b = JSON.parse(init.body);
    if (init.headers?.authorization !== "Bearer re_test" || emailDown) return json(500, { message: "down" });
    emails.push(b);
    return json(200, { id: "e" + emails.length });
  }
  if (u.host === "sheets.googleapis.com") {
    if (init.headers?.authorization !== "Bearer tok") return json(401, { error: { message: "no auth" } });
    if (rateLimited) return json(429, { error: { message: "Quota exceeded for quota metric 'Read requests'" } });
    const m = u.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(?::batchUpdate|\/values\/(.+)|\/values(:batchGet))?$/);
    const id = decodeURIComponent(m[1]);
    calls.push(init.method + " " + u.pathname); if (process.env.DBG) console.log("G", init.method, decodeURIComponent(u.pathname), u.search);
    try {
      if (m[3]) {
        const ranges = u.searchParams.getAll("ranges");
        return json(200, { valueRanges: await Promise.all(ranges.map((range) => tool("get_values", { spreadsheetId: id, range }))) });
      }
      if (m[2]) return json(200, await tool("get_values", { spreadsheetId: id, range: decodeURIComponent(m[2]), valueRenderOption: u.searchParams.get("valueRenderOption") ?? undefined }));
      if (u.pathname.endsWith(":batchUpdate")) {
        if (id === ACCESS) accessWrites.push(JSON.parse(init.body));
        if (id === "DEMO_ORDERSLIP_SHEET_ID") osWrites.push(JSON.parse(init.body));
        return json(200, (await tool("update_spreadsheet", { spreadsheetId: id, ...JSON.parse(init.body) })).content);
      }
      return json(200, (await tool("get_spreadsheet", { spreadsheetId: id })).content);
    } catch (e) {
      return json(400, { error: { message: e.message } });
    }
  }
  return realFetch(url, init);
};

const { startServer } = await import("../../dev-server.mjs");
const server = await startServer(0);
const base = `http://localhost:${server.address().port}`;
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
  if (!ok) failed++;
};
const { forgetCache, winnipegAt } = await import("../../api/_access.js");
const { PAGES } = await import("../../api/_pages.js");
const { withLevel, withLevels } = await import("../../api/app.js");
// The 倉庫 page holds two apps (倉庫 + 落貨): one <meta> level tag each.
const whPage = (stock, orderslip) => withLevels(PAGES.stock, ["stock", "orderslip"], { stock, orderslip });
const { createHash } = await import("node:crypto");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const tab = (t) => win.__ss[ACCESS].tabs.find((x) => x.title === t);
const isDead = (text) => !/key|密碼|stock|groupbuy|app=|鑰匙|申請|裝置/i.test(text) && text.includes("<svg");
const accessReq = (body, headers = {}) =>
  realFetch(base + "/api/access", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const sheetsReq = (headers, body) =>
  realFetch(base + "/api/sheets", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (q, headers = {}) => realFetch(`${base}/${q}`, { headers });
const code = (label) => tab("設定").grid.find((row) => row[0] === label)?.[1];
const GB = "DEMO_GROUPBUY_SHEET_ID";
const WH = "DEMO_WAREHOUSE_SHEET_ID";
const OS = "DEMO_ORDERSLIP_SHEET_ID";
const tick = (t, row, col, v) => { tab(t).grid[row][col] = v ? "TRUE" : "FALSE"; forgetCache(); };
/** Owner picks 閱讀 / 寫入 / blank in 鑰匙 (col 1 = 倉庫, 2 = 團購, 6 = 落貨). */
const setLevel = (row, col, v) => { tab("鑰匙").grid[row][col] = v; forgetCache(); };
let r, text;

// --- setup + gate -----------------------------------------------------------------
r = await get("?invite=wrong");
check("wrong invite → dead page", r.status === 404 && isDead(await r.text()));
check("first use created 鑰匙 / 裝置 / 邀請 / 設定", tab("鑰匙")?.grid[0].join("|") === "名|倉庫|團購|申請|申請時間|Key 指紋|落貨|免 Passkey" &&
  tab("裝置")?.grid[0].join("|") === "名|批准|裝置|登記時間|Key 指紋|Passkey ID|算法|公鑰" &&
  tab("邀請")?.grid[0].join("|") === "邀請碼|倉庫|團購|畀邊個|建立時間|到期|可用次數|已用|落貨" && !!tab("設定"));
check("original tab left alone", win.__ss[ACCESS].tabs[0].title === "工作表1");
const admin = code("管理碼");
check("設定 has a long 管理碼 and no fixed invite codes", /^[a-z2-9]{24}$/.test(admin ?? "") && !code("倉庫邀請碼") && !code("團購邀請碼") && !code("倉庫＋團購邀請碼"));
for (const q of ["?admin=wrong", "?admin=", `?admin=${admin}&key=${"k".repeat(32)}`, `?admin=${admin}&invite=x`, `?admin=${admin}&app=stock`]) {
  r = await get(q);
  check(`GET /${q.replace(admin, "<管理碼>")} → dead`, r.status === 404 && isDead(await r.text()), `→ ${r.status}`);
}
r = await get(`?admin=${admin}`);
text = await r.text();
check("GET /?admin=<管理碼> → 管理 page", r.status === 200 && text.includes("整條連結"));
{
  const hrefs = [...text.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const codes = await Promise.all(hrefs.map(async (h) => (await realFetch(base + h)).status));
  const mf = await (await realFetch(base + "/icons/admin.webmanifest")).json();
  check("管理 page links its 4 icon files, all load; manifest keeps the page URL", hrefs.length === 4 && hrefs.every((h) => h.includes("admin")) &&
    codes.every((c) => c === 200) && !("start_url" in mf) && mf.short_name === "邀請", JSON.stringify(hrefs));
}
r = await accessReq({ action: "admin-create", admin: "wrong".repeat(5), apps: ["stock"] });
check("admin api with wrong 管理碼 → 404, nothing written", r.status === 404 && tab("邀請").grid.length === 1);
r = await accessReq({ action: "admin-create", admin, apps: ["nope"] });
check("admin api: no real app picked → 400", r.status === 400 && tab("邀請").grid.length === 1);
r = await accessReq({ action: "admin-create", admin, apps: ["stock"], days: -3 });
check("admin api: bad expiry → 400", r.status === 400);
{
  forgetCache();
  let n = calls.length;
  await get(`?admin=${admin}`);
  check("reading the whole 鑰匙簿 = 1 Google request (values:batchGet)", calls.length - n === 1 && calls.at(-1).endsWith("/values:batchGet"), calls.slice(n).join());
  await accessReq({ action: "admin-list", admin });
  check("管理 list within 30 s: answered from cache, 0 requests", calls.length - n === 1, calls.slice(n).join());
  await accessReq({ action: "admin-create", admin, apps: ["stock"] }); // tab ids not cached yet
  n = calls.length;
  r = await accessReq({ action: "admin-create", admin, apps: ["stock"] });
  const code1 = (await r.json()).invite.code;
  await accessReq({ action: "admin-list", admin });
  check("make a link + reload the list = 1 read + 1 write + 1 read (tab ids cached)", calls.length - n === 3 && calls.slice(n).filter((c) => c.startsWith("GET")).length === 2, calls.slice(n).join());
  for (const row of tab("邀請").grid.slice(1).map((x) => x[0])) await accessReq({ action: "admin-revoke", admin, code: row });
  check("(test links removed)", tab("邀請").grid.length === 1 && !!code1);
}
const mkInvite = async (apps, extra = {}) => (await (await accessReq({ action: "admin-create", admin, apps, uses: null, days: null, ...extra })).json()).invite.code;
const inv = { groupbuy: await mkInvite(["groupbuy"]), both: await mkInvite(["stock", "groupbuy", "nope"]) };
{
  const row = tab("邀請").grid.find((x) => x[0] === inv.both);
  check("邀請 row: code, ☑ 倉庫 ☑ 團購, time, no expiry / limit, 已用 0, 落貨 ☐", /^[a-z2-9]{16}$/.test(inv.both) && row[1] === "TRUE" && row[2] === "TRUE" &&
    /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(row[4]) && row[5] === "" && row[6] === "" && row[7] === "0" && row[8] === "FALSE", JSON.stringify(row));
}
for (const q of ["?app=stock", "?app=stock&key=wrong", "?app=nope&key=x", "", "?app=&key=", "?key=" + "k".repeat(32), `?invite=${inv.groupbuy}&app=stock`]) {
  r = await get(q);
  check(`GET /${q} → dead`, r.status === 404 && isDead(await r.text()), `→ ${r.status}`);
}
check("dead page links no icon / manifest", !/<link/i.test(await (await get("?app=stock&key=wrong")).text()));
r = await accessReq({ action: "register", invite: "nope", name: "x" });
check("api register with wrong invite → 404", r.status === 404);
r = await accessReq({ action: "register", invite: inv.groupbuy, name: "  " });
check("api register without name → 400", r.status === 400 && tab("鑰匙").grid.length === 1);
r = await accessReq({ action: "request", key: "x".repeat(32), app: "groupbuy" });
check("no self-service app request", r.status === 400);
for (const [which, want, not] of [["groupbuy", "團購記錄", "倉庫存貨"], ["both", "倉庫存貨", null]]) {
  const html = await (await get(`?invite=${inv[which]}`)).text();
  check(`${which} invite form lists only its apps`, html.includes(want) && (!not || !html.includes(not)) && !html.includes('type="checkbox"'));
}

// --- devices (Chromium contexts, each with its own virtual Face ID) ---------------------
const browser = await chromium.launch();
const errs = [];
async function device() {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errs.push(String(e)));
  if (process.env.DBG) page.on("console", (m) => console.log("C", m.text()));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const cookie = async () => (await ctx.cookies()).filter((c) => c.name.startsWith("sw_")).map((c) => `${c.name}=${c.value}`).join("; ");
  return { ctx, page, cdp, authenticatorId, cookie };
}
// the owner makes 阿明's link on the 管理 page (defaults: 倉庫 only, 1 use, 7 days)
const O = await device();
O.page.on("dialog", (d) => d.accept());
await O.ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
await O.page.goto(`${base}/?admin=${admin}`);
await O.page.waitForSelector("#people .mute");
check("管理 page opens on the 批准 tab; nobody yet", (await O.page.getAttribute("#tabPeople", "aria-selected")) === "true" &&
  (await O.page.locator("#invites-tab").isHidden()) && (await O.page.innerText("#people")).includes("未有人申請") && (await O.page.locator("#count").isHidden()));
await O.page.click("#tabInvites");
await O.page.waitForSelector(".inv");
check("…邀請連結 tab shows the invite form; URL keeps ?admin + #invites", (await O.page.locator("#people-tab").isHidden()) &&
  new URL(O.page.url()).searchParams.get("admin") === admin && new URL(O.page.url()).hash === "#invites");
check("管理 page lists the links made so far", (await O.page.locator(".inv").count()) === 2 && (await O.page.locator("#legacy").isHidden()));
check("管理 page: 倉庫 ticked by default, 團購 / 落貨 not", (await O.page.isChecked("input[value=stock]")) && !(await O.page.isChecked("input[value=groupbuy]")) && !(await O.page.isChecked("input[value=orderslip]")));
check("管理 page: 落貨 is a part of 倉庫存貨 (存貨／出入記錄 + 落貨 under one heading), not an app of its own",
  (await O.page.innerText("#f .gh")) === "倉庫存貨" && (await O.page.locator("#f .gh ~ label.chk.sub").allInnerTexts()).join("|") === "存貨／出入記錄|落貨" &&
  (await O.page.locator('img[src="/icons/orderslip.svg"]').count()) === 0);
await O.page.uncheck("input[value=stock]");
await O.page.click("text=整條連結");
check("管理 page: nothing picked → asks for an app", (await O.page.innerText("#err")).includes("最少揀一個"));
await O.page.check("input[value=stock]");
await O.page.fill("input[name=note]", "阿明");
await O.page.click("text=整條連結");
await O.page.waitForSelector("#out:not([hidden])");
const amLink = await O.page.inputValue("#link");
inv.stock = new URL(amLink).searchParams.get("invite");
check("管理 page: new link shown", amLink.startsWith(`${base}/?invite=`) && /^[a-z2-9]{16}$/.test(inv.stock), amLink);
check("管理 page: WhatsApp button carries the link", decodeURIComponent((await O.page.getAttribute("#wa", "href")).split("text=")[1]).endsWith(amLink));
await O.page.click("#copy");
check("管理 page: 複製 copies the link", (await O.page.evaluate(() => navigator.clipboard.readText())) === amLink);
{
  const row = tab("邀請").grid.find((x) => x[0] === inv.stock);
  const days = (Date.parse(row?.[5].replace(" ", "T") + "Z") - Date.parse(row?.[4].replace(" ", "T") + "Z")) / 86400_000;
  check("邀請 row: 倉庫 only, 畀 阿明, 7 days, 1 use, 落貨 ☐", row[1] === "TRUE" && row[2] === "FALSE" && row[3] === "阿明" && days === 7 && row[6] === "1" && row[7] === "0" && row[8] === "FALSE", JSON.stringify(row));
}
check("管理 page: list now has 3 links, newest first", (await O.page.locator(".inv").count()) === 3 && (await O.page.locator(".inv").first().innerText()).includes("阿明"));
await O.page.screenshot({ path: new URL("web_admin.png", import.meta.url).pathname });

const A = await device(); // 阿明's phone
const page = A.page;

await page.goto(`${base}/?app=stock&key=nope`);
check("UI wrong key: no text, only the picture", (await page.innerText("body")).trim() === "" && (await page.title()).trim().replace(/\u200b/g, "") === "" && (await page.locator("svg").count()) === 1);
await page.screenshot({ path: new URL("web_dead.png", import.meta.url).pathname });

// 阿明 gets the 倉庫 invite
await page.goto(`${base}/?invite=${inv.stock}`);
check("stock invite form shows 倉庫 only", /批准之後可以用：\s*倉庫存貨\s*$/m.test(await page.innerText("form")) && !(await page.innerText("body")).includes("團購"));
await page.screenshot({ path: new URL("web_invite.png", import.meta.url).pathname });
await page.click("text=遞交申請");
check("form needs a name", (await page.innerText("#err")).includes("名"));
await page.fill("input[name=name]", "阿明 <b>");
await page.click("text=遞交申請");
await page.waitForURL(/\/\?key=/, { timeout: 8000 });
const myKey = new URL(page.url()).searchParams.get("key");
const mk = encodeURIComponent(myKey);
check("got a long random key", /^[A-Za-z0-9_-]{32}$/.test(myKey), myKey);
let body = await page.innerText("body");
check("key page: asks to register this device; 倉庫 等緊批准; no 開啟", body.includes("登記呢部裝置") && body.includes("阿明 <b>") &&
  /倉庫存貨\s*存貨／出入記錄\s*等緊批准/.test(body) && !body.includes("團購") && (await page.locator("#unlock").count()) === 0 && (await page.locator("a.btn").count()) === 0, body.replace(/\s+/g, " "));
await page.screenshot({ path: new URL("web_key_register.png", import.meta.url).pathname });
const amRow = tab("鑰匙").grid[1];
check("鑰匙 row: all three apps blank, 申請=倉庫, fingerprint only, 免 Passkey blank", amRow[0] === "阿明 <b>" && amRow[1] === "" && amRow[2] === "" && amRow[3] === "倉庫" &&
  amRow[5] === sha(myKey) && amRow[6] === "" && amRow[7] === "" && !JSON.stringify(win.__ss[ACCESS]).includes(myKey), JSON.stringify(amRow));
check("owner emailed on applying: 新申請 with the apps + the link's note", emails.length === 1 && emails[0].subject.includes("阿明") && emails[0].subject.includes("新申請：倉庫（存貨／出入記錄）") &&
  emails[0].text.includes("「倉庫」入面「存貨／出入記錄」同「落貨」、「團購」揀") && emails[0].text.includes("未登記裝置") && emails[0].text.includes("邀請連結備註：阿明") && emails[0].text.includes(ACCESS), emails[0]?.subject);
check("1-use link: counted, then dead", tab("邀請").grid.find((x) => x[0] === inv.stock)?.[7] === "1" && (await get(`?invite=${inv.stock}`)).status === 404);
r = await accessReq({ action: "register", invite: inv.stock, name: "第二個人" });
check("1-use link: a second sign-up → 404, no new row", r.status === 404 && tab("鑰匙").grid.length === 2);
await O.page.reload();
await O.page.waitForSelector(".inv");
{
  const first = O.page.locator(".inv").first();
  const t = await first.innerText();
  check("管理 page: used-up link shows 用完 · 已用：1 / 1, no 複製", t.includes("用完") && t.includes("已用：1 / 1") && (await first.locator("text=複製").count()) === 0, t.replace(/\s+/g, " "));
  await first.locator("text=停用").click();
  await O.page.waitForFunction(() => document.querySelectorAll(".inv").length === 2);
  check("管理 page: 停用 deletes its 邀請 row", !tab("邀請").grid.some((x) => x[0] === inv.stock) && tab("邀請").grid.length === 3);
}

// registers this phone with "Face ID"
await page.click("#enroll");
await page.waitForSelector("text=呢部裝置等緊批准", { timeout: 15000 });
await page.screenshot({ path: new URL("web_key_pending.png", import.meta.url).pathname });
{
  const cells = accessWrites.findLast((w) => w.requests?.[0]?.appendCells?.sheetId === tab("鑰匙").sheetId)?.requests[0].appendCells.rows[0].values ?? [];
  const dv = cells[1]?.dataValidation;
  check("new 鑰匙 row: 倉庫 / 團購 / 落貨 are 閱讀／寫入 dropdowns", dv?.condition?.type === "ONE_OF_LIST" && dv.strict &&
    dv.condition.values.map((v) => v.userEnteredValue).join("|") === "閱讀|寫入" && JSON.stringify(cells[2]?.dataValidation) === JSON.stringify(dv) &&
    JSON.stringify(cells[6]?.dataValidation) === JSON.stringify(dv) && !cells[7]?.dataValidation &&
    cells[7]?.userEnteredValue?.stringValue === "", JSON.stringify(cells[7]));
}
const devA = tab("裝置").grid[1];
check("裝置 row: unticked, label, fingerprint, passkey id, ES256 public key", devA?.[0] === "阿明 <b>" && devA[1] === "FALSE" && devA[2] === "Linux · Chrome" &&
  devA[4] === sha(myKey) && devA[5].length > 10 && devA[6] === "-7" && devA[7].startsWith("MFkw"), JSON.stringify(devA));
check("owner emailed again: 新裝置 with the device and apps", emails.length === 2 && emails[1].subject.includes("阿明") && emails[1].subject.includes("新裝置：Linux · Chrome") &&
  emails[1].text.includes("申請用：倉庫") && emails[1].text.includes("「鑰匙」tab") && emails[1].text.includes(ACCESS), emails[1]?.subject);
const ckA = await A.cookie();
const cookA = (await A.ctx.cookies()).find((c) => c.name.startsWith("sw_"));
check("session cookie: HttpOnly, Lax, per key", cookA?.httpOnly && cookA.sameSite === "Lax" && cookA.name === "sw_" + sha(myKey).slice(0, 12));
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("nothing approved yet: api → 401", r.status === 401);

// owner sets 阿明 to 寫入 for 倉庫 — but the device is still pending
setLevel(1, 1, "寫入");
r = await get(`?app=stock&key=${mk}`, { cookie: ckA });
text = await r.text();
check("person ok, device pending: app URL → key page", r.status === 200 && text.includes("呢部裝置等緊批准"));
check("key page: own home-screen icon + iPhone launch screens", text.includes('<link rel="apple-touch-icon" href="/icons/key-180.png" />') &&
  text.includes('href="/icons/key.webmanifest"') && text.includes('content="我的鑰匙"') && (text.match(/apple-touch-startup-image/g) ?? []).length === 24);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("person ok, device pending: api → 401", r.status === 401);
r = await accessReq({ action: "status", key: myKey }, { cookie: ckA });
check("status says device pending", (await r.json()).device === "pending");

// owner ticks the device
tick("裝置", 1, 1, true);
await page.reload();
check("key page: 開啟 倉庫", (await page.getAttribute("a.btn.stock", "href")) === `/?app=stock&key=${mk}` && !(await page.innerText("body")).includes("登記呢部裝置"));
await page.screenshot({ path: new URL("web_key.png", import.meta.url).pathname });
r = await get(`?app=stock&key=${mk}`, { cookie: ckA });
check("approved: stock app opens, told 倉庫 寫入 / 落貨 none", r.status === 200 && (await r.text()) === whPage("write", null) &&
  whPage("write", null).includes('<meta name="app-access-stock" content="write" />') && whPage("write", null).includes('<meta name="app-access-orderslip" content="none" />'));
r = await get(`?app=stock&key=${mk}`);
check("…but not without this device's cookie", (await r.text()).includes("確認呢部裝置"));
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("approved: stock api ok", r.status === 200);
r = await sheetsReq({ "x-app-key": myKey }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("api without cookie → 401", r.status === 401);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA.replace(/.$/, (c) => (c === "A" ? "B" : "A")) }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("api with tampered cookie → 401", r.status === 401);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: GB } });
check("not ticked for 團購: api → 401", r.status === 401);

// owner also sets 團購 (never asked) to 寫入 → works, no extra email
setLevel(1, 2, "寫入");
const auth = { "x-app-key": myKey, cookie: ckA };
r = await sheetsReq(auth, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("api other app's sheet → 403", r.status === 403);
r = await sheetsReq(auth, { app: "groupbuy", tool: "update_spreadsheet", input: { spreadsheetId: GB, requests: [{ deleteSheet: { sheetId: 0 } }] } });
check("api disallowed request type → 400", r.status === 400);
r = await sheetsReq(auth, { app: "groupbuy", tool: "get_values", input: { spreadsheetId: GB, range: "'2026-11-23'!A1:I3" } });
check("api get_values", r.status === 200 && (await r.json()).values.length === 3);
check("owner-ticked 團購: no extra email", emails.length === 2);
for (const app of ["stock", "groupbuy"]) {
  const html = await (await get(`?app=${app}&key=${mk}`, { cookie: ckA })).text();
  const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const codes = await Promise.all(hrefs.map(async (h) => (await realFetch(base + h)).status));
  check(`${app} page links its 4 icon files and all load`, hrefs.length === 4 && hrefs.every((h) => h.includes(app)) && codes.every((c) => c === 200));
}

// both apps in the browser
await page.goto(`${base}/?app=groupbuy&key=${mk}`);
await page.waitForSelector("text=Alice", { timeout: 10000 }).catch(async (e) => { console.log(await page.innerText("body"), errs); throw e; });
const thumb = page.locator('[role=slider][aria-label^="訂單 1 標記已領取"]');
const bb = await thumb.boundingBox();
const track = await thumb.locator("xpath=..").boundingBox();
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
await page.mouse.down();
await page.mouse.move(bb.x + track.width, bb.y + bb.height / 2, { steps: 10 });
await page.mouse.up();
await page.locator('[role=slider][aria-label^="訂單 1 改返未領取"]').waitFor({ timeout: 5000 });
await page.waitForTimeout(300);
const row = win.__ss[GB].tabs[1].grid[1];
check("groupbuy pickup written via /api/sheets", row[7] === "TRUE" && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(row[8]), JSON.stringify(row));
await page.click('button[aria-label="訂單 1 加員工備註"]');
await page.fill("#staff-note-1", "已打電話");
await page.click("text=儲存");
await page.locator("#staff-note-1").waitFor({ state: "detached", timeout: 5000 });
check("groupbuy staff note written to J via /api/sheets", win.__ss[GB].tabs[1].grid[0][9] === "員工備註" && win.__ss[GB].tabs[1].grid[1][9] === "已打電話", JSON.stringify(win.__ss[GB].tabs[1].grid[1]));
await page.screenshot({ path: new URL("web_gb.png", import.meta.url).pathname });
await page.goto(`${base}/?app=stock&key=${mk}`);
await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
check("stock list renders", (await page.innerText("body")).includes("春卷皮"));
check("寫入: editing buttons shown, no 只可閱讀", (await page.locator("text=＋ 新增貨品").count()) === 1 && (await page.locator("text=只可閱讀").count()) === 0);
await page.screenshot({ path: new URL("web_wh.png", import.meta.url).pathname });

// Faster start: the page has a loading splash React replaces, and ZXing
// (barcode library) is a separate file fetched only when scanning needs it.
check("stock page: splash in HTML, ZXing not inlined", PAGES.stock.includes('<img src="/icons/stock.svg" alt="" width="96"') &&
  /\/vendor\/zxing-[0-9a-f]{12}\.js/.test(PAGES.stock) && !PAGES.stock.includes("ZXingBrowser=") && PAGES.stock.length < 500_000, PAGES.stock.length);
check("stock page: splash gone once the app renders", (await page.locator('img[src="/icons/stock.svg"][width="96"]').count()) === 0);
check("ZXing not loaded before scanning", (await page.evaluate(() => typeof window.ZXingBrowser)) === "undefined");
{
  // A photo of a code (QR: the only kind ZXing can draw), decoded by the
  // lazily fetched ZXing (headless Chromium has no BarcodeDetector).
  const { MultiFormatWriter, BarcodeFormat } = require("@zxing/library");
  const m = new MultiFormatWriter().encode("4891234567890", BarcodeFormat.QR_CODE, 240, 240, new Map());
  let bars = "";
  for (let y = 0; y < m.getHeight(); y++) for (let x = 0; x < m.getWidth(); x++) if (m.get(x, y)) bars += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
  const bp = await page.context().newPage();
  await bp.setViewportSize({ width: m.getWidth(), height: m.getHeight() });
  await bp.setContent(`<body style="margin:0;background:#fff"><svg width="${m.getWidth()}" height="${m.getHeight()}" shape-rendering="crispEdges" style="display:block">${bars}</svg></body>`);
  const png = await bp.screenshot();
  await bp.close();
  await page.click('[aria-label="用相機掃描條碼搜尋"]');
  await page.locator('[role=dialog] input[type=file]').setInputFiles({ name: "code.png", mimeType: "image/png", buffer: png });
  await page.locator("[role=dialog]").waitFor({ state: "detached", timeout: 10000 });
  const vals = await page.locator("input").evaluateAll((els) => els.map((e) => e.value));
  check("scan from photo works via the lazily loaded ZXing", vals.includes("4891234567890") && (await page.evaluate(() => typeof window.ZXingBrowser)) === "object", JSON.stringify(vals));
}

// --- 閱讀 (read only) -------------------------------------------------------------------
setLevel(1, 2, "閱讀");
r = await sheetsReq(auth, { app: "groupbuy", tool: "get_values", input: { spreadsheetId: GB, range: "'2026-11-23'!A1:I3" } });
check("閱讀: get_values ok", r.status === 200);
r = await sheetsReq(auth, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: GB } });
check("閱讀: get_spreadsheet ok", r.status === 200);
const gbBefore = JSON.stringify(win.__ss[GB]);
r = await sheetsReq(auth, { app: "groupbuy", tool: "update_spreadsheet", input: { spreadsheetId: GB, requests: [{ updateCells: { start: { sheetId: 0, rowIndex: 1, columnIndex: 7 }, rows: [{ values: [{ userEnteredValue: { stringValue: "TRUE" } }] }], fields: "userEnteredValue" } }] } });
let j = await r.json();
check("閱讀: update_spreadsheet → 403 read_only, Sheet untouched", r.status === 403 && j.error?.code === "read_only" && j.error.message.includes("閱讀") && JSON.stringify(win.__ss[GB]) === gbBefore, JSON.stringify(j));
r = await sheetsReq({ ...auth, cookie: auth.cookie + "; lang=en" }, { app: "groupbuy", tool: "update_spreadsheet", input: { spreadsheetId: GB, requests: [{ deleteDimension: { range: { sheetId: 0, dimension: "ROWS", startIndex: 1, endIndex: 2 } } }] } });
check("閱讀: refusal in English too", r.status === 403 && (await r.json()).error.message.startsWith("You have read-only access"));
r = await sheetsReq(auth, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("閱讀 for 團購 leaves 倉庫 at 寫入", r.status === 200);
r = await get(`?app=groupbuy&key=${mk}`, { cookie: ckA });
check("閱讀: groupbuy page told read", (await r.text()) === withLevel(PAGES.groupbuy, "read"));
await page.goto(`${base}/?app=groupbuy&key=${mk}`);
await page.waitForSelector("text=Alice", { timeout: 10000 });
check("閱讀 UI (團購): 只可閱讀 shown, no swipe to pick up", (await page.locator("text=只可閱讀").count()) === 1 && (await page.locator("[role=slider]").count()) === 0 &&
  (await page.innerText("body")).includes("已領取"));
// The ✎ buttons live on the order cards (inside the order <ul>); the
// "✎ 員工備註" filter chip above the list is also a <button> with a ✎,
// so the count is scoped to the cards.
check("閱讀 UI (團購): staff note shown, no ✎ to add or edit", (await page.innerText("body")).includes("已打電話") && (await page.locator("ul button", { hasText: "✎" }).count()) === 0);
await page.screenshot({ path: new URL("web_gb_readonly.png", import.meta.url).pathname });
setLevel(1, 1, "閱讀");
await page.goto(`${base}/?app=stock&key=${mk}`);
await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
body = await page.innerText("body");
const noEdit = await page.evaluate(() => ["新增貨品", "多選", "入貨", "出貨", "補貨架", "已補好", "編輯"].filter((w) => [...document.querySelectorAll("button:not([aria-label*='篩選'])")].some((b) => b.textContent.trim().replace(/^＋\s*/, "") === w)));
check("閱讀 UI (倉庫): 只可閱讀 shown; no add / select / in / out / shelf / edit buttons; no quantity input",
  body.includes("只可閱讀") && noEdit.length === 0 && (await page.locator("input[type=number]").count()) === 0 && (await page.locator("button[aria-label^='增加']").count()) === 0, JSON.stringify(noEdit));
await page.click("text=出入記錄");
await page.waitForTimeout(300);
check("閱讀 UI (倉庫): stock log readable, no 編輯", (await page.locator("section[aria-label='出入記錄'] li").count()) > 0 &&
  (await page.locator("section[aria-label='出入記錄'] button", { hasText: "編輯" }).count()) === 0);
await page.screenshot({ path: new URL("web_wh_readonly.png", import.meta.url).pathname });
r = await accessReq({ action: "status", key: myKey }, { cookie: ckA });
j = await r.json();
check("status reports each app's level", j.apps.stock.level === "read" && j.apps.groupbuy.level === "read" && j.apps.stock.ok === true, JSON.stringify(j.apps));
text = await (await get(`?key=${mk}`, { cookie: ckA })).text();
check("key page: 已批准 · 只可閱讀", (text.match(/只可閱讀/g) ?? []).length === 2 && !text.includes("可以改"));
setLevel(1, 1, "寫入");
setLevel(1, 2, "寫入");
text = await (await get(`?key=${mk}`, { cookie: ckA })).text();
check("key page: 已批准 · 可以改", (text.match(/可以改/g) ?? []).length === 2 && !text.includes("只可閱讀"));
setLevel(1, 2, "亂打嘢");
r = await sheetsReq(auth, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: GB } });
check("anything but 閱讀／寫入 = no access", r.status === 401);
setLevel(1, 2, "寫入");

// --- 落貨記錄 (orderslip): own Sheet + read-only join to the stock Sheet -----
// 阿明 has no 落貨 permission yet: the api refuses, and the page is not the app.
r = await sheetsReq(auth, { app: "orderslip", tool: "get_spreadsheet", input: { spreadsheetId: OS } });
check("no 落貨 yet: orderslip api → 401", r.status === 401);
{
  const invOS = await mkInvite(["orderslip"]);
  const row = tab("邀請").grid.find((x) => x[0] === invOS);
  check("落貨 invite row: 落貨 ☑ only (col I)", row[1] === "FALSE" && row[2] === "FALSE" && row[8] === "TRUE", JSON.stringify(row));
  text = await (await get(`?invite=${invOS}`)).text();
  check("落貨 invite form: 倉庫存貨 · 落貨 only (one app, its 落貨 part)", /倉庫存貨 <span class="mute">落貨<\/span>/.test(text) &&
    !text.includes("存貨／出入記錄") && !text.includes("團購記錄") && !/icons\/(orderslip|groupbuy)\.svg/.test(text));
  await accessReq({ action: "admin-revoke", admin, code: invOS });
}
setLevel(1, 6, "寫入");
text = await (await get(`?key=${mk}`, { cookie: ckA })).text();
check("key page: 落貨 added, all three 可以改", text.includes("落貨") && (text.match(/可以改/g) ?? []).length === 3 && !text.includes("只可閱讀"));
r = await get(`?app=orderslip&key=${mk}`, { cookie: ckA });
check("approved: ?app=orderslip opens the 倉庫 page, told 倉庫 寫入 + 落貨 寫入", r.status === 200 && (await r.text()) === whPage("write", "write") &&
  whPage("write", "write").includes('<meta name="app-access-orderslip" content="write" />'));
{
  const html = await (await get(`?app=orderslip&key=${mk}`, { cookie: ckA })).text();
  const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const codes = await Promise.all(hrefs.map(async (h) => (await realFetch(base + h)).status));
  check("?app=orderslip page links the 倉庫 icon files and all load", hrefs.length === 4 && hrefs.every((h) => h.includes("stock")) && codes.every((c) => c === 200), JSON.stringify(hrefs));
}
r = await sheetsReq(auth, { app: "orderslip", tool: "get_spreadsheet", input: { spreadsheetId: OS } });
check("orderslip: own Sheet reads ok", r.status === 200);
r = await sheetsReq(auth, { app: "orderslip", tool: "get_values", input: { spreadsheetId: WH, range: "Sheet1!A1:H2" } });
check("orderslip: stock Sheet (join) reads ok", r.status === 200);
r = await sheetsReq(auth, { app: "orderslip", tool: "get_values", input: { spreadsheetId: GB, range: "'2026-11-23'!A1:B2" } });
check("orderslip: a third Sheet → 403", r.status === 403);
const osBefore = JSON.stringify(win.__ss[OS]);
const whBefore = JSON.stringify(win.__ss[WH]);
r = await sheetsReq(auth, { app: "orderslip", tool: "update_spreadsheet", input: { spreadsheetId: WH, requests: [{ updateCells: { start: { sheetId: 0, rowIndex: 1, columnIndex: 6 }, rows: [{ values: [{ userEnteredValue: { numberValue: 99 } }] }], fields: "userEnteredValue" } }] } });
check("orderslip: write to the stock Sheet → 403, both Sheets untouched", r.status === 403 && JSON.stringify(win.__ss[WH]) === whBefore && JSON.stringify(win.__ss[OS]) === osBefore, JSON.stringify(await r.json()));

// the app itself: names joined live from stock, totals, short / pending / missing
await page.goto(`${base}/?app=orderslip&key=${mk}`);
await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
body = await page.innerText("body");
{
  const totals = (await page.locator('#panel-orders [aria-label="呢日總數"]').innerText()).replace(/\s+/g, " ");
  check("orderslip list renders: joined name + packing, totals 4 樣 · 落貨 9 · 實收 2", body.includes("7's") &&
    /4 共幾樣/.test(totals) && /9 落貨總數/.test(totals) && /2 實收總數/.test(totals), totals);
}
check("orderslip opens on the 落貨 tab of the 倉庫 app", (await page.getAttribute("header nav button[role=tab][aria-selected=true]", "aria-controls")) === "panel-orders" &&
  (await page.locator("#panel-stock").count()) === 0);
check("orderslip: 倉存冇呢隻 / 送少咗 / 未到貨 chips shown", body.includes("倉存冇呢隻") && body.includes("送少咗") && body.includes("未到貨"));
check("orderslip: handwritten no-code row shown as written", body.includes("肉卷盒9x9"));
check("orderslip: 重新載入 in the header, no 開 Sheet buttons", (await page.locator("header button", { hasText: "重新載入" }).count()) === 1 &&
  !body.includes("開落貨單 Sheet") && !body.includes("開倉存 Sheet") && (await page.locator("footer").count()) === 0);
check("orderslip: 寫入 shows 編輯, no 只可閱讀", (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 4 && (await page.locator("text=只可閱讀").count()) === 0);
await page.screenshot({ path: new URL("web_os.png", import.meta.url).pathname });
{
  // Edit the first row (1212965, Sheet row 2): record 實收 2, keep the rest.
  await page.locator("button", { hasText: "編輯" }).first().click();
  await page.fill("#row2-received", "2");
  const c0 = calls.length;
  await page.click("text=儲存");
  await page.locator("#row2-received").waitFor({ state: "detached", timeout: 5000 });
  await page.waitForLoadState("networkidle");
  const during = calls.slice(c0);
  const osReads = during.filter((c) => c.startsWith("GET") && c.includes(OS));
  check("save + list reload: stock join cached (no stock read), no tab-list read, 6 落貨 reads (2 check + 2 verify + 2 list)",
    !during.some((c) => c.includes(WH)) && !osReads.some((c) => !c.includes("/values/")) && osReads.length === 6, JSON.stringify(during));
  const g = win.__ss[OS].tabs[0].grid[1];
  check("orderslip edit writes I only: 實收 2, F/H/J untouched", g[8] === "2" && g[5] === "2" && g[7] === "" && g[9] === "", JSON.stringify(g));
  const rq = osWrites.at(-1)?.requests ?? [];
  check("…one updateCells, I as a NUMBER (not text '2')", rq.length === 1 && rq[0].updateCells.start.columnIndex === 8 &&
    rq[0].updateCells.rows[0].values[0].userEnteredValue?.numberValue === 2, JSON.stringify(rq));
  await page.waitForSelector("text=實收", { timeout: 5000 });
}
{
  // 備註 on a formula row (9999999, Sheet row 3): type text → static text;
  // empty it again → the marker comes back as a real FORMULA, not text.
  const H = `${OS}|2026-12-02|2|7`;
  const formula = win.__fx[H];
  const editRow3 = async () => {
    await page.locator("li", { has: page.locator("text=9999999") }).locator("button", { hasText: "編輯" }).click();
    await page.locator("#row3-received").waitFor({ timeout: 5000 });
  };
  const save = async () => {
    await page.click("text=儲存");
    await page.locator("#row3-received").waitFor({ state: "detached", timeout: 5000 });
    await page.waitForLoadState("networkidle"); // the list re-reads the Sheet
  };
  await editRow3();
  const notesBox = page.locator("#row3-notes");
  check("formula 備註 starts empty in the editor (marker not editable text)", (await notesBox.inputValue()) === "");
  await notesBox.fill("單上寫 1cs");
  const n0 = osWrites.length;
  await save();
  let rq = osWrites.at(-1)?.requests ?? [];
  check("typed 備註 → H only, as text, formula gone", osWrites.length === n0 + 1 && rq.length === 1 && rq[0].updateCells.start.columnIndex === 7 &&
    rq[0].updateCells.rows[0].values[0].userEnteredValue?.stringValue === "單上寫 1cs" && win.__fx[H] === undefined &&
    win.__ss[OS].tabs[0].grid[2][7] === "單上寫 1cs", JSON.stringify(rq));
  {
    const li = page.locator("li", { has: page.locator("text=9999999") });
    check("not-in-stock row shows BOTH the 倉存冇呢隻 chip and its typed note",
      (await li.locator("text=單上寫 1cs").count()) === 1 && (await li.locator("text=倉存冇呢隻").count()) >= 1);
  }
  await editRow3();
  check("…and the editor shows it next time", (await notesBox.inputValue()) === "單上寫 1cs");
  await notesBox.fill("");
  await save();
  rq = osWrites.at(-1)?.requests ?? [];
  check("emptied 備註 → canonical marker restored as formulaValue (not stringValue)", rq.length === 1 &&
    rq[0].updateCells.rows[0].values[0].userEnteredValue?.formulaValue === formula && win.__fx[H] === formula, JSON.stringify(rq));
  // Saving again with nothing changed writes nothing at all.
  await editRow3();
  const n1 = osWrites.length;
  await save();
  check("save with nothing changed → no write", osWrites.length === n1);
  // 重新載入 drops the caches: the stock Sheet is read again.
  const c1 = calls.length;
  await page.click("header >> button:has-text(\"重新載入\")");
  await page.waitForLoadState("networkidle");
  check("重新載入 re-reads the stock Sheet and the tab list", calls.slice(c1).some((c) => c.includes(WH)) &&
    calls.slice(c1).some((c) => c === `GET /v4/spreadsheets/${OS}`), JSON.stringify(calls.slice(c1)));
}
{
  // The handwritten no-code row (Sheet row 5) is deleted in the Sheet
  // while it is open in the editor: row 5 is now empty, its code is
  // still blank — the save must be refused, not written into row 5.
  await page.locator("li", { has: page.locator("text=肉卷盒9x9") }).locator("button", { hasText: "編輯" }).click();
  await page.fill("#row5-received", "3");
  const grid = win.__ss[OS].tabs[0].grid;
  const removed = grid.splice(4, 1);
  const before = JSON.stringify(grid);
  const n = osWrites.length;
  await page.click("text=儲存");
  await page.waitForSelector("text=呢一行喺 Sheet 度已經變咗", { timeout: 5000 });
  check("no-code row moved away → refused, nothing written", osWrites.length === n && JSON.stringify(grid) === before);
  grid.splice(4, 0, ...removed);
  await page.reload();
  await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
}
{
  // 全部日子搵貨: every date tab in ONE values:batchGet, grouped by item.
  const c0 = calls.length;
  await page.click("button[role=tab]:has-text(\"全部日子搵貨\")");
  await page.waitForSelector("text=已讀 2 日", { timeout: 10000 });
  await page.waitForLoadState("networkidle");
  const during = calls.slice(c0);
  check("全部日子搵貨: 1 tabs read + 1 batchGet for every day, no per-day reads",
    during.filter((c) => c.endsWith(`${OS}/values:batchGet`)).length === 1 &&
    during.filter((c) => c === `GET /v4/spreadsheets/${OS}`).length === 1 &&
    !during.some((c) => c.includes(`${OS}/values/`)), JSON.stringify(during));
  await page.fill("input[type=search]", "嘉美雞");
  const grp = page.locator("[data-testid=global-group]");
  await grp.first().waitFor({ timeout: 5000 });
  const txt = (await grp.first().innerText()).replace(/\s+/g, " ");
  check("全部日子搵貨: 嘉美雞 → one item, 2 days newest first, total 3, received / DO shown",
    (await grp.count()) === 1 && txt.includes("1212965") && txt.includes("2 日落過") && /合共 3/.test(txt) &&
    txt.indexOf("2026-12-02") < txt.indexOf("2026-11-30") && txt.includes("#99301"), txt);
  await page.fill("input[type=search]", "#99313");
  await page.waitForSelector("text=26-30去腸有尾白蝦肉", { timeout: 5000 });
  check("全部日子搵貨: search by DO no. finds the item", (await grp.count()) === 1);
  await page.fill("input[type=search]", "zzz-nothing");
  await page.waitForSelector("text=都冇落過呢隻貨", { timeout: 5000 });
  check("全部日子搵貨: no edit buttons in the results", (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 0);
  await page.fill("input[type=search]", "1212965");
  await page.screenshot({ path: new URL("web_os_global.png", import.meta.url).pathname });
  await page.locator("[data-testid=global-group] button", { hasText: "2026-11-30" }).click();
  await page.waitForSelector("#panel-orders h2:has-text(\"2026-11-30\")", { timeout: 5000 });
  await page.waitForSelector("text=#99301", { timeout: 5000 });
  check("tap a day → that day's order, search pre-filled with the code",
    (await page.inputValue("input[type=search]")) === "1212965" && (await page.locator("text=#99301").count()) >= 1);
  r = await sheetsReq(auth, { app: "stock", tool: "batch_get_values", input: { spreadsheetId: OS, ranges: ["'2026-12-02'!A1:B2"] } });
  check("batch_get_values on another app's Sheet → 403", r.status === 403);
  r = await sheetsReq(auth, { app: "orderslip", tool: "batch_get_values", input: { spreadsheetId: OS, ranges: [] } });
  check("batch_get_values with no ranges → 400", r.status === 400);
  await page.goto(`${base}/?app=orderslip&key=${mk}`);
  await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
}
// --- 閱讀 for 落貨: server 403 + hidden edit controls, other apps unaffected ---
setLevel(1, 6, "閱讀");
r = await sheetsReq(auth, { app: "orderslip", tool: "get_values", input: { spreadsheetId: OS, range: "'2026-12-02'!A1:J3" } });
check("閱讀 (落貨): get_values ok", r.status === 200);
r = await sheetsReq(auth, { app: "orderslip", tool: "batch_get_values", input: { spreadsheetId: OS, ranges: ["'2026-12-02'!A1:J3", "'2026-11-30'!A1:J3"] } });
j = await r.json();
check("閱讀 (落貨): batch_get_values (全部日子搵貨) ok, ranges in order", r.status === 200 && j.valueRanges?.length === 2 && j.valueRanges[1].values[1]?.[9] === "#99301", JSON.stringify(j));
const osBefore2 = JSON.stringify(win.__ss[OS]);
r = await sheetsReq(auth, { app: "orderslip", tool: "update_spreadsheet", input: { spreadsheetId: OS, requests: [{ updateCells: { start: { sheetId: 111, rowIndex: 1, columnIndex: 8 }, rows: [{ values: [{ userEnteredValue: { stringValue: "5" } }] }], fields: "userEnteredValue" } }] } });
j = await r.json();
check("閱讀 (落貨): update_spreadsheet → 403 read_only, Sheet untouched", r.status === 403 && j.error?.code === "read_only" && j.error.message.includes("閱讀") && JSON.stringify(win.__ss[OS]) === osBefore2, JSON.stringify(j));
r = await get(`?app=orderslip&key=${mk}`, { cookie: ckA });
check("閱讀 (落貨): page told 落貨 read, 倉庫 still write", (await r.text()) === whPage("write", "read"));
await page.goto(`${base}/?app=orderslip&key=${mk}`);
await page.waitForSelector("text=永達 嘉美雞", { timeout: 10000 });
check("閱讀 UI (落貨): 只可閱讀 shown, no 編輯 buttons", (await page.locator("text=只可閱讀").count()) === 1 && (await page.locator("#panel-orders button", { hasText: "編輯" }).count()) === 0);
{
  // Same page, 倉庫 tab: still 寫入 there (the badge follows the tab on screen).
  await page.click("header nav button[role=tab]:has-text(\"存貨\")");
  await page.waitForSelector("#panel-stock >> text=永達 嘉美雞", { timeout: 10000 });
  check("閱讀 for 落貨 only: 存貨 tab has no 只可閱讀 and shows 新增貨品", (await page.locator("text=只可閱讀").count()) === 0 &&
    (await page.locator("#panel-stock button", { hasText: "新增貨品" }).count()) === 1);
  await page.click("header nav button[role=tab]:has-text(\"落貨\")");
}
await page.screenshot({ path: new URL("web_os_readonly.png", import.meta.url).pathname });
r = await sheetsReq(auth, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("閱讀 for 落貨 leaves 倉庫 at 寫入", r.status === 200);
setLevel(1, 6, "寫入");
// 落貨 only (倉庫 blank): the 倉庫 link still opens the page, with just 落貨.
setLevel(1, 1, "");
r = await get(`?app=stock&key=${mk}`, { cookie: ckA });
check("落貨 only: ?app=stock serves the page with 倉庫 none / 落貨 寫入", r.status === 200 && (await r.text()) === whPage(null, "write"));
r = await sheetsReq(auth, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("落貨 only: stock api → 401", r.status === 401);
await page.goto(`${base}/?app=stock&key=${mk}`);
await page.waitForSelector("#panel-orders >> text=永達 嘉美雞", { timeout: 10000 });
check("落貨 only: no tab bar, no 存貨 panel, opens straight on 落貨", (await page.locator("header nav").count()) === 0 && (await page.locator("#panel-stock").count()) === 0);
setLevel(1, 1, "寫入");

const bad = await page.evaluate(async () => (await fetch("/api/sheets", { method: "POST", headers: { "content-type": "application/json", "x-app-key": "bad" }, body: JSON.stringify({ app: "stock" }) })).status);
check("api from page with bad key → 401", bad === 401);

// --- the link is shared: another phone ------------------------------------------------
const B = await device();
await B.page.goto(`${base}/?app=stock&key=${mk}`);
body = await B.page.innerText("body");
check("other phone: key page asks to confirm this device, no 開啟", body.includes("確認呢部裝置") && (await B.page.locator("a.btn").count()) === 0);
await B.page.screenshot({ path: new URL("web_key_confirm.png", import.meta.url).pathname });
await B.page.click("#unlock");
await B.page.waitForFunction(() => document.getElementById("err").textContent.length > 0, null, { timeout: 15000 });
check("other phone: Face ID finds no passkey → told to register", (await B.page.innerText("#err")).includes("登記呢部裝置"));
await B.page.click("#enroll");
await B.page.waitForSelector("text=呢部裝置等緊批准", { timeout: 15000 });
check("other phone: new pending 裝置 row, owner emailed 新裝置", tab("裝置").grid.length === 3 && tab("裝置").grid[2][1] === "FALSE" &&
  emails.length === 3 && emails[2].subject.includes("新裝置"), emails[2]?.subject);
const ckB = await B.cookie();
r = await get(`?app=stock&key=${mk}`, { cookie: ckB });
text = await r.text();
check("other phone: app URL still key page", text.includes("<title>我的鑰匙</title>") && !text.includes("app-access-stock"));
r = await sheetsReq({ "x-app-key": myKey, cookie: ckB }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("other phone: api → 401", r.status === 401);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("阿明's phone unaffected", r.status === 200);

// forged sign-ins
const fakeCd = (challenge, type = "webauthn.get") => Buffer.from(JSON.stringify({ type, challenge, origin: base })).toString("base64url");
r = await accessReq({ action: "passkey-get", key: myKey, credential: { id: devA[5], clientDataJSON: fakeCd("x"), authenticatorData: "AAAA", signature: "AAAA" } });
check("forged sign-in (bad challenge) → rejected", r.status === 400);
const html = await (await get(`?key=${mk}`)).text();
const getChal = JSON.parse(html.match(/const C=(\{.*?\}),T0/)[1].replace(/\\u003c/g, "<")).get;
const adBytes = Buffer.concat([createHash("sha256").update("localhost").digest(), Buffer.from([5, 0, 0, 0, 1])]);
r = await accessReq({ action: "passkey-get", key: myKey, credential: { id: devA[5], clientDataJSON: fakeCd(getChal), authenticatorData: adBytes.toString("base64url"), signature: Buffer.alloc(70, 1).toString("base64url") } });
check("forged sign-in (right challenge, wrong signature) → 401, no cookie", r.status === 401 && !r.headers.get("set-cookie"));
r = await accessReq({ action: "passkey-get", key: myKey, credential: { id: "nope", clientDataJSON: fakeCd(getChal) } });
check("sign-in with unknown passkey → 404", r.status === 404);

// --- same passkey in another cookie jar (synced passkey / iPhone home-screen app) ------
const H = await device();
const { credentials } = await A.cdp.send("WebAuthn.getCredentials", { authenticatorId: A.authenticatorId });
await H.cdp.send("WebAuthn.addCredential", { authenticatorId: H.authenticatorId, credential: credentials[0] });
await H.page.goto(`${base}/?app=groupbuy&key=${mk}`);
await H.page.click("#unlock");
await H.page.waitForSelector("text=Alice", { timeout: 15000 });
check("synced passkey: Face ID unlocks straight into the app, no new device, no email", tab("裝置").grid.length === 3 && emails.length === 3);

// --- owner revokes ----------------------------------------------------------------------
tick("裝置", 1, 1, false);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("device unticked: api → 401", r.status === 401);
r = await sheetsReq({ "x-app-key": myKey, cookie: await H.cookie() }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("…for every cookie jar using that passkey", r.status === 401);
r = await get(`?app=stock&key=${mk}`, { cookie: ckA });
check("device unticked: app URL → key page (等緊批准)", (await r.text()).includes("呢部裝置等緊批准"));
tick("裝置", 1, 1, true);
tab("裝置").grid.splice(2, 1); // owner deletes the other phone's row
forgetCache();
r = await get(`?key=${mk}`, { cookie: ckB });
check("deleted device: its cookie counts for nothing → register again", (await r.text()).includes("確認呢部裝置"));
setLevel(1, 1, "");
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
check("app blanked for the person: api → 401", r.status === 401);
r = await sheetsReq({ "x-app-key": myKey, cookie: ckA }, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: GB } });
check("…other app still fine", r.status === 200);

// more people: both-apps invite (client's apps list ignored), email down
emailDown = true;
r = await accessReq({ action: "register", invite: inv.both, name: "阿芳", apps: ["stock"] });
const fangKey = (await r.json()).key;
check("both invite → 申請 倉庫、團購", r.status === 200 && tab("鑰匙").grid[2]?.[0] === "阿芳" && tab("鑰匙").grid[2][3] === "倉庫、團購");
emailDown = false;
r = await accessReq({ action: "register", invite: inv.groupbuy, name: "阿強", apps: ["stock", "groupbuy"] });
check("groupbuy invite → 申請 團購 only", r.status === 200 && tab("鑰匙").grid[3]?.[3] === "團購");
check("email down: 阿芳 still registered, no email; 阿強 emailed 新申請：團購", emails.length === 4 && emails[3].subject.includes("阿強 新申請：團購"), emails[3]?.subject);

// someone registered on ANOTHER server instance: an unknown key re-reads (at most every 2 s)
r = await accessReq({ action: "status", key: fangKey });
const ghostKey = "g".repeat(32);
tab("鑰匙").grid.push(["阿華", "FALSE", "FALSE", "倉庫", "2026-11-25 13:00", sha(ghostKey)]);
r = await get(`?key=${ghostKey}`);
check("unknown key within 2 s of a read: no extra Google read (dead page)", r.status === 404);
await new Promise((z) => setTimeout(z, 2100));
r = await get(`?key=${ghostKey}`);
text = await r.text();
check("…after 2 s: re-read finds the new row → key page", r.status === 200 && text.includes("阿華") && text.includes("登記呢部裝置"));
let before = calls.length;
for (const k of ["x".repeat(32), "y".repeat(32), "z".repeat(32)]) await get(`?key=${k}`);
check("wrong keys right after a re-read don't hit Google", calls.length === before, `${calls.length - before} calls`);

// 設定 rows can move; deleting a person kills the link; stopping an invite closes it
tab("設定").grid.unshift(["我自己加嘅一行", "abc"]);
forgetCache();
check("設定 rows moved: 管理碼 still works", (await get(`?admin=${admin}`)).status === 200);
check("…and the invites too", (await get(`?invite=${inv.groupbuy}`)).status === 200);
tab("鑰匙").grid.splice(1, 1);
forgetCache();
for (const q of [`?key=${mk}`, `?app=groupbuy&key=${mk}`]) {
  r = await get(q, { cookie: ckA });
  check(`deleted person: ${q.replace(mk, "<key>")} → dead, even with the device cookie`, r.status === 404 && isDead(await r.text()));
}
r = await accessReq({ action: "status", key: fangKey });
check("other person untouched", r.status === 200 && (await r.json()).name === "阿芳");
r = await accessReq({ action: "admin-revoke", admin, code: inv.groupbuy });
check("團購 invite stopped (api) → dead page", r.status === 200 && (await get(`?invite=${inv.groupbuy}`)).status === 404);
r = await accessReq({ action: "admin-revoke", admin, code: inv.groupbuy });
check("stopping it again → 404", r.status === 404);
r = await accessReq({ action: "register", invite: "", name: "y" });
check("blank invite never matches a blank code", r.status === 404);
check("倉庫＋團購 invite still open", (await get(`?invite=${inv.both}`)).status === 200);
{
  const row = tab("邀請").grid.find((x) => x[0] === inv.both);
  check("no-limit link counts its sign-up (阿芳)", row[7] === "1", JSON.stringify(row));
  const setExp = (v) => { row[5] = v; forgetCache(); };
  setExp("2020-01-01 00:00");
  check("expired link → dead", (await get(`?invite=${inv.both}`)).status === 404);
  setExp("43831"); // owner typed a date: Sheets keeps a serial number (2020-01-01)
  check("expired link (date typed into Sheets) → dead", (await get(`?invite=${inv.both}`)).status === 404);
  setExp("73051"); // 2099-12-31
  check("future date typed into Sheets → open", (await get(`?invite=${inv.both}`)).status === 200);
  row[6] = "1"; forgetCache();
  check("limit lowered to what's used → dead", (await get(`?invite=${inv.both}`)).status === 404);
  row[6] = ""; row[1] = "FALSE"; row[2] = "FALSE"; forgetCache();
  check("no app ticked on the row → dead", (await get(`?invite=${inv.both}`)).status === 404);
  row[2] = "TRUE"; forgetCache();
  text = await (await get(`?invite=${inv.both}`)).text();
  check("owner ticks apps in the 邀請 tab → form follows", text.includes("團購記錄") && !text.includes("倉庫存貨"));
}
r = await accessReq({ action: "admin-list", admin });
j = await r.json();
check("admin-list: rows + states", r.status === 200 && j.invites.length === 1 && j.invites[0].state === "ok" && j.legacy.length === 0, JSON.stringify(j));

// --- 管理 page 批准 tab: approve a new person + device without touching the Sheet ------
{
  const Q = await device(); // 阿偉's phone
  const qInvite = await mkInvite(["stock", "groupbuy"]);
  await Q.page.goto(`${base}/?invite=${qInvite}`);
  await Q.page.fill("input[name=name]", "阿偉");
  await Q.page.click("text=遞交申請");
  await Q.page.waitForURL(/\/\?key=/, { timeout: 8000 });
  const qKey = new URL(Q.page.url()).searchParams.get("key");
  const qk = encodeURIComponent(qKey);
  await Q.page.click("#enroll");
  await Q.page.waitForSelector("text=呢部裝置等緊批准", { timeout: 15000 });
  const qId = sha(qKey);
  const keyRow = () => tab("鑰匙").grid.find((x) => x[5] === qId);
  const devRow = () => tab("裝置").grid.find((x) => x[4] === qId);
  const P = O.page;
  await P.goto(`${base}/?admin=${admin}#people`);
  await P.reload(); // same page, only the #hash changed
  const card = P.locator(`.person[data-id="${qId}"]`);
  await card.waitFor();
  const t0 = await card.innerText();
  check("批准 tab: 阿偉 waiting at the top, both apps marked ● asked, device waiting", (await P.locator("#pending .person").first().getAttribute("data-id")) === qId &&
    (await card.locator(".tag").count()) === 2 && t0.includes("Linux · Chrome") && t0.startsWith("阿偉") &&
    (await card.locator("button[data-act=approve]").count()) === 1 && Number(await P.innerText("#count")) >= 1, t0.replace(/\s+/g, " "));
  check("批准 tab: no fingerprints / passkey ids shown", !t0.includes(qId) && !t0.includes(devRow()[5]));
  check("批准 tab: 倉庫 block holds two rows (存貨／出入記錄, 落貨), then 團購; no 落貨 app icon",
    (await card.locator(".app").evaluateAll((rows) => rows.map((r) => r.className + ":" + r.querySelector(".n").firstChild.textContent))).join("|") ===
      "app grp:倉庫|app sub:存貨／出入記錄|app sub:落貨|app:團購" &&
    (await card.locator(".app.sub").nth(1).locator("button[data-app=orderslip]").count()) === 3 && (await card.locator('img[src="/icons/orderslip.svg"]').count()) === 0);
  await P.screenshot({ path: new URL("web_admin_people.png", import.meta.url).pathname, fullPage: true });
  let n = accessWrites.length;
  await card.locator('button[data-app=stock][data-level=write]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] button[data-app=stock][data-level=write]`)?.classList.contains("on"), qId);
  const w = accessWrites.slice(n).flatMap((x) => x.requests);
  check("寫入 for 倉庫 → 鑰匙 B = 寫入, a dropdown cell, one write", keyRow()[1] === "寫入" && keyRow()[2] === "" && w.length === 1 &&
    w[0].updateCells?.rows[0].values[0].dataValidation?.condition?.type === "ONE_OF_LIST", JSON.stringify(keyRow()));
  await card.locator('button[data-app=groupbuy][data-level=read]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] button[data-app=groupbuy][data-level=read]`)?.classList.contains("on"), qId);
  check("閱讀 for 團購 → 鑰匙 C = 閱讀; still waiting (device)", keyRow()[2] === "閱讀" && (await P.locator(`#pending .person[data-id="${qId}"]`).count()) === 1);
  r = await get(`?app=stock&key=${qk}`, { cookie: await Q.cookie() });
  check("…app still closed while the device waits", (await r.text()).includes("呢部裝置等緊批准"));
  n = accessWrites.length;
  await card.locator("button[data-act=approve]").click();
  await P.waitForSelector(`#people details.person[data-id="${qId}"]`);
  const dw = accessWrites.slice(n).flatMap((x) => x.requests)[0];
  check("批准 device → 裝置 B ☑ (checkbox cell); 阿偉 moves to 全部用家", devRow()[1] === "TRUE" && dw?.updateCells?.rows[0].values[0].dataValidation?.condition?.type === "BOOLEAN" &&
    (await P.locator(`#pending .person[data-id="${qId}"]`).count()) === 0, JSON.stringify(devRow()));
  const sum = await P.locator(`details.person[data-id="${qId}"] summary`).innerText();
  check("collapsed row sums up: 倉庫（存貨 寫入）· 團購 閱讀 · 1 部", sum.includes("倉庫（存貨 寫入） · 團購 閱讀 · 1 部"), sum.replace(/\s+/g, " "));
  await Q.page.waitForSelector("a.btn.groupbuy", { timeout: 25000 }); // key page polls every 20 s
  check("阿偉's key page updated by itself: 開啟 倉庫 + 團購, 團購 只可閱讀", (await Q.page.locator("a.btn.stock").count()) === 1 && (await Q.page.innerText("body")).includes("只可閱讀"));
  const qa = { "x-app-key": qKey, cookie: await Q.cookie() };
  r = await sheetsReq(qa, { app: "groupbuy", tool: "update_spreadsheet", input: { spreadsheetId: GB, requests: [] } });
  check("閱讀 set on the 管理 page is enforced by the api", r.status === 403);
  r = await sheetsReq(qa, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
  check("倉庫 api works", r.status === 200);
  const open = P.locator(`details.person[data-id="${qId}"]`);
  await open.locator("summary").click();
  await open.locator("button[data-act=disable]").click(); // confirm() accepted
  await P.waitForSelector(`#pending .person[data-id="${qId}"]`);
  check("停用 device → 裝置 B ☐, back to 等緊批准, api 401", devRow()[1] === "FALSE" &&
    (await sheetsReq(qa, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } })).status === 401);
  await card.locator("button[data-act=approve]").click();
  await P.waitForSelector(`#people details.person[data-id="${qId}"][open]`);
  check("批准 again; the open row stays open after the refresh", devRow()[1] === "TRUE");
  await P.screenshot({ path: new URL("web_admin_people_open.png", import.meta.url).pathname, fullPage: true });
  await open.locator('button[data-app=groupbuy][data-level=""]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] button[data-app=groupbuy][data-level=""]`)?.classList.contains("on"), qId);
  check("冇 for 團購 → 鑰匙 C blank, 團購 api 401, 阿偉 waiting again (asked for 團購)", keyRow()[2] === "" &&
    (await P.locator(`#pending .person[data-id="${qId}"]`).count()) === 1 &&
    (await sheetsReq(qa, { app: "groupbuy", tool: "get_values", input: { spreadsheetId: GB, range: "'2026-11-23'!A1:B2" } })).status === 401);
  // API guards
  r = await accessReq({ action: "admin-set-level", admin: "wrong".repeat(5), user: qId, app: "groupbuy", level: "write" });
  check("admin-set-level with wrong 管理碼 → 404, nothing written", r.status === 404 && keyRow()[2] === "");
  r = await accessReq({ action: "admin-set-level", admin, user: qId, app: "groupbuy", level: "owner" });
  check("admin-set-level: bad level → 400", r.status === 400 && keyRow()[2] === "");
  r = await accessReq({ action: "admin-set-level", admin, user: qId, app: "nope", level: "write" });
  check("admin-set-level: bad app → 400", r.status === 400);
  r = await accessReq({ action: "admin-set-level", admin, user: "0".repeat(64), app: "stock", level: "write" }, { cookie: "lang=en" });
  check("admin-set-level: unknown person → 404 (English message)", r.status === 404 && (await r.json()).error.message.startsWith("That person wasn't found"));
  r = await accessReq({ action: "admin-device", admin, device: "nope", ok: true });
  check("admin-device: unknown device → 404", r.status === 404);
  r = await accessReq({ action: "admin-people", admin });
  j = await r.json();
  check("admin-people lists 阿偉 with 1 device", r.status === 200 && j.people.find((p) => p.id === qId)?.devices.length === 1);
  // delete the device, then the person
  await card.locator("button[data-act=remove]").click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"]`)?.innerText.includes("未登記裝置"), qId);
  check("刪除 device → 裝置 row gone", !devRow());
  r = await get(`?app=stock&key=${qk}`, { cookie: await Q.cookie() });
  check("…that phone is back to registering", (await r.text()).includes("登記呢部裝置"));
  const keys = tab("鑰匙").grid.length;
  await P.locator(`.person[data-id="${qId}"] button[data-act=remove-person]`).click();
  await P.waitForFunction((id) => !document.querySelector(`.person[data-id="${id}"]`), qId);
  check("刪除呢個人 → 鑰匙 row gone, key page dead", !keyRow() && tab("鑰匙").grid.length === keys - 1 && (await get(`?key=${qk}`)).status === 404);
  await Q.ctx.close();
  await accessReq({ action: "admin-revoke", admin, code: qInvite });
  await P.click("#tabInvites"); // the checks below are on the 邀請連結 tab
}

// --- 免 Passkey: one person's key opens their apps on any device, no passkey,
//     for 7 / 30 / 90 days (鑰匙 H = end time), then passkey again by itself ------
{
  const sInvite = await mkInvite(["stock"]);
  r = await accessReq({ action: "register", invite: sInvite, name: "阿珊" });
  const sKey = (await r.json()).key;
  const sk = encodeURIComponent(sKey);
  const sId = sha(sKey);
  const keyRow = () => tab("鑰匙").grid.find((x) => x[5] === sId);
  const setH = (v) => { keyRow()[7] = v; forgetCache(); };
  // H holds "now + d days" (Winnipeg), give or take the test's own run time
  const isIn = (d) => { const v = keyRow()[7]; const want = Date.now() + d * 86400_000;
    return [-120_000, -60_000, 0, 60_000].some((x) => winnipegAt(want + x) === v); };
  const stockGet = (headers = {}) => sheetsReq({ "x-app-key": sKey, ...headers }, { app: "stock", tool: "get_spreadsheet", input: { spreadsheetId: WH } });
  await accessReq({ action: "admin-set-level", admin, user: sId, app: "stock", level: "read" });
  r = await get(`?app=stock&key=${sk}`);
  check("免 Passkey off (default): 閱讀 set but no device → key page asks to register, api 401",
    (await r.text()).includes("登記呢部裝置") && (await stockGet()).status === 401 && keyRow()[7] === "");
  r = await accessReq({ action: "admin-no-passkey", admin: "wrong".repeat(5), user: sId, days: 30 });
  check("admin-no-passkey with wrong 管理碼 → 404, nothing written", r.status === 404 && keyRow()[7] === "");
  r = await accessReq({ action: "admin-no-passkey", admin, user: "0".repeat(64), days: 30 });
  check("admin-no-passkey: unknown person → 404", r.status === 404);
  r = await accessReq({ action: "admin-no-passkey", admin, user: sId, days: 365 });
  check("admin-no-passkey: only 7 / 30 / 90 days (365 → 400, nothing written)", r.status === 400 && keyRow()[7] === "");
  // the owner turns it on for 30 days from the 批准 tab (confirm() accepted)
  const P = O.page;
  await P.goto(`${base}/?admin=${admin}#people`);
  await P.reload();
  const card = P.locator(`.person[data-id="${sId}"]`);
  await card.waitFor();
  check("批准 tab: 免 Passkey off by default, 關 / 7 / 30 / 90 日, no warning box",
    (await card.locator('button[data-np="0"]').getAttribute("aria-pressed")) === "true" &&
    (await card.locator(".np button").allTextContents()).join("|") === "關|7 日|30 日|90 日" &&
    (await P.locator("#npBox").isHidden()) && (await card.locator(".pill.warn").count()) === 0);
  let n = accessWrites.length;
  await card.locator("summary").click();
  await card.locator('button[data-np="30"]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] .np`)?.classList.contains("on"), sId);
  const w = accessWrites.slice(n).flatMap((x) => x.requests);
  check("免 Passkey 30 日 → 鑰匙 H = now + 30 days (text, checkbox gone), one write", isIn(30) && w.length === 1 &&
    w[0].updateCells?.start?.columnIndex === 7 && !w[0].updateCells.rows[0].values[0].dataValidation &&
    w[0].updateCells.fields.includes("dataValidation"), JSON.stringify(keyRow()));
  const ct = await card.innerText();
  check("批准 tab: red tag + warning box with the end date; card says 仲有 30 日", (await card.locator(".pill.warn").count()) === 1 &&
    (await P.innerText("#npBox")).includes("免 Passkey（1 人）") && (await P.innerText("#npBox")).includes(`阿珊（到 ${keyRow()[7].slice(5)}）`) &&
    ct.includes("免 Passkey：唔使登記裝置") && ct.includes(`到 ${keyRow()[7].slice(5)} · 仲有 30 日`), ct.replace(/\s+/g, " "));
  await P.screenshot({ path: new URL("web_admin_no_passkey.png", import.meta.url).pathname, fullPage: true });
  r = await get(`?app=stock&key=${sk}`);
  check("免 Passkey: app opens with no cookie at all, told 閱讀", r.status === 200 && (await r.text()) === whPage("read", null));
  check("免 Passkey: stock api ok without any cookie", (await stockGet()).status === 200);
  r = await sheetsReq({ "x-app-key": sKey }, { app: "stock", tool: "update_spreadsheet", input: { spreadsheetId: WH, requests: [] } });
  check("免 Passkey: 閱讀 still enforced (write → 403)", r.status === 403 && (await r.json()).error.code === "read_only");
  r = await sheetsReq({ "x-app-key": sKey }, { app: "groupbuy", tool: "get_spreadsheet", input: { spreadsheetId: GB } });
  check("免 Passkey: an app not set (團購) stays closed", r.status === 401);
  r = await accessReq({ action: "status", key: sKey });
  check("免 Passkey: status says device approved", (await r.json()).device === "approved");
  r = await get(`?app=stock&key=wrong${sk}`);
  check("免 Passkey: a wrong key is still the dead page", r.status === 404);
  {
    const S = await device(); // any browser, no passkey registered
    await S.page.goto(`${base}/?key=${sk}`);
    const body = await S.page.innerText("body");
    check("免 Passkey key page: 開啟 倉庫, no register / unlock, says until when, warns not to share", (await S.page.locator("a.btn.stock").count()) === 1 &&
      !body.includes("登記呢部裝置") && (await S.page.locator("#unlock").count()) === 0 && body.includes("千祈唔好畀其他人") &&
      body.includes(`到 ${keyRow()[7]}（Winnipeg 時間）之前唔使登記裝置`), body.replace(/\s+/g, " "));
    await S.page.click("a.btn.stock");
    await S.page.waitForSelector("text=春卷皮", { timeout: 15000 });
    check("免 Passkey: stock app loads its data in the browser", (await S.page.locator("text=只可閱讀").count()) === 1);
    await S.ctx.close();
  }
  const emailsBefore = emails.length;
  r = await accessReq({ action: "admin-people", admin });
  j = await r.json();
  check("admin-people: noPasskey + noPasskeyUntil for 阿珊 only; no email sent", j.people.find((p) => p.id === sId)?.noPasskey === true &&
    j.people.find((p) => p.id === sId)?.noPasskeyUntil === keyRow()[7] && j.people.filter((p) => p.noPasskey).length === 1 && emails.length === emailsBefore);
  // already on: picking another length restarts it from now, no confirm needed
  await card.locator('button[data-np="7"]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] .np`)?.innerText.includes("仲有 7 日"), sId);
  check("免 Passkey on → 7 日: H = now + 7 days", isIn(7), keyRow()[7]);
  // off again from the page → passkey needed again at once
  await card.locator('button[data-np="0"]').click();
  await P.waitForFunction((id) => document.querySelector(`.person[data-id="${id}"] button[data-np="0"]`)?.classList.contains("on"), sId);
  check("免 Passkey 關 → 鑰匙 H blank, api 401 again, warning box gone", keyRow()[7] === "" && (await stockGet()).status === 401 &&
    (await P.locator("#npBox").isHidden()));
  // it runs out by itself: an end time in the past = passkey again, no write needed
  setH(winnipegAt(Date.now() + 86400_000));
  check("(H set to tomorrow by hand → api ok)", (await stockGet()).status === 200);
  setH(winnipegAt(Date.now() - 60_000));
  n = accessWrites.length;
  r = await get(`?app=stock&key=${sk}`);
  check("免 Passkey expired: app needs a device again (register page), api 401, status none, nothing written",
    (await r.text()).includes("登記呢部裝置") && (await stockGet()).status === 401 &&
    (await (await accessReq({ action: "status", key: sKey })).json()).device === "none" && accessWrites.length === n);
  await P.reload();
  await card.waitFor();
  check("批准 tab: expired → grey 免 Passkey 過咗期 tag, says so, 關 pressed, not in the warning box",
    (await card.locator(".pill.old").count()) === 1 && (await card.locator(".pill.warn").count()) === 0 &&
    (await card.textContent()).includes("已經過咗期，而家要 passkey") && (await P.locator("#npBox").isHidden()) &&
    (await card.locator('button[data-np="0"]').getAttribute("aria-pressed")) === "true");
  // the end time is checked on every request, not only when the 鑰匙簿 is read
  setH(winnipegAt(Date.now() + 60_000));
  check("(H one minute ahead → api ok)", (await stockGet()).status === 200);
  {
    const realNow = Date.now;
    Date.now = () => realNow() + 120_000; // two minutes later, same cached copy
    try {
      check("免 Passkey runs out mid-cache: api 401 without a new read", (await stockGet()).status === 401);
    } finally {
      Date.now = realNow;
    }
  }
  // a ☑ (first 免 Passkey version, or ticked by hand) → dated 30 days from now, once
  setH("TRUE");
  n = accessWrites.length;
  check("☑ in H → api ok", (await stockGet()).status === 200);
  const tw = accessWrites.slice(n).flatMap((x) => x.requests);
  check("…and H rewritten to now + 30 days (one write, H only)", isIn(30) && tw.length === 1 && tw[0].updateCells?.start?.columnIndex === 7 &&
    !tw[0].updateCells.rows[0].values[0].dataValidation, JSON.stringify(tw));
  forgetCache();
  n = accessWrites.length;
  await stockGet();
  check("…not rewritten again on the next read", accessWrites.length === n);
  setH("FALSE");
  check("☐ in H → passkey needed", (await stockGet()).status === 401);
  // a date typed into the cell (Sheets keeps a day number): until 00:00 that day
  const inTenDays = winnipegAt(Date.now() + 10 * 86400_000).slice(0, 10);
  setH(String(Math.round(Date.parse(inTenDays + "T00:00:00Z") / 86400_000) + 25569));
  r = await accessReq({ action: "admin-people", admin });
  check("date typed into H → on until 00:00 that day", (await stockGet()).status === 200 &&
    (await r.json()).people.find((p) => p.id === sId)?.noPasskeyUntil === `${inTenDays} 00:00`);
  setH("唔知");
  check("anything else in H (notes) → passkey needed", (await stockGet()).status === 401);
  // a 鑰匙簿 from before 免 Passkey: H1 header empty → filled once, nothing else touched
  setH("");
  tab("鑰匙").grid[0][7] = "";
  forgetCache();
  n = accessWrites.length;
  await accessReq({ action: "status", key: sKey });
  const hw = accessWrites.slice(n).flatMap((x) => x.requests);
  check("old 鑰匙簿: 免 Passkey header added to H1 only", tab("鑰匙").grid[0][7] === "免 Passkey" && hw.length === 1 &&
    hw[0].updateCells?.start?.rowIndex === 0 && hw[0].updateCells.start.columnIndex === 7, JSON.stringify(hw));
  tab("鑰匙").grid[0][7] = "我嘅備註";
  keyRow()[7] = "TRUE";
  forgetCache();
  n = accessWrites.length;
  await accessReq({ action: "status", key: sKey });
  check("…but an H1 the owner already used is left alone, and a ☑ under it is theirs (no 免 Passkey, not rewritten)",
    tab("鑰匙").grid[0][7] === "我嘅備註" && accessWrites.length === n && (await stockGet()).status === 401 && keyRow()[7] === "TRUE");
  tab("鑰匙").grid[0][7] = "免 Passkey";
  setH("");
  await accessReq({ action: "admin-remove-person", admin, user: sId });
  await accessReq({ action: "admin-revoke", admin, code: sInvite });
  check("(阿珊 removed: key dead)", !keyRow() && (await get(`?key=${sk}`)).status === 404);
  await P.click("#tabInvites"); // the checks below are on the 邀請連結 tab
}

// old fixed codes in 設定 (from before the 管理 page) keep working until blanked
tab("設定").grid.push(["倉庫邀請碼", "oldfixedcode234"]);
forgetCache();
text = await (await get("?invite=oldfixedcode234")).text();
check("old fixed 倉庫邀請碼 still opens the 倉庫 form", text.includes("倉庫存貨") && !text.includes("團購記錄"));
r = await accessReq({ action: "register", invite: "oldfixedcode234", name: "舊連結" });
check("…and signs up for 倉庫", r.status === 200 && tab("鑰匙").grid.at(-1)[3] === "倉庫");
r = await accessReq({ action: "admin-list", admin });
check("管理 page is told about the old codes", JSON.stringify((await r.json()).legacy) === JSON.stringify([{ label: "倉庫邀請碼", apps: ["stock"] }]));
tab("設定").grid.push(["團購邀請碼", "oldfixedcode567"]);
forgetCache();
await O.page.reload();
await O.page.waitForSelector("#legacyBox:not([hidden])");
check("管理 page lists each old code with 移除", (await O.page.locator("#legacy .inv").count()) === 2 &&
  (await O.page.locator("#legacy .inv").first().innerText()).includes("倉庫邀請碼") && (await O.page.locator("#legacy button", { hasText: "移除" }).count()) === 2);
await O.page.screenshot({ path: new URL("web_admin_legacy.png", import.meta.url).pathname, fullPage: true });
const setRows = tab("設定").grid.length;
await O.page.locator("#legacy .inv", { hasText: "倉庫邀請碼" }).locator("text=移除").click();
await O.page.waitForFunction(() => document.querySelectorAll("#legacy .inv").length === 1);
check("移除 deletes that 設定 row only", !tab("設定").grid.some((x) => x[0] === "倉庫邀請碼") && tab("設定").grid.length === setRows - 1 &&
  tab("設定").grid.some((x) => x[0] === "團購邀請碼") && !!code("管理碼"));
check("removed old code → dead", (await get("?invite=oldfixedcode234")).status === 404 && (await get("?invite=oldfixedcode567")).status === 200);
r = await accessReq({ action: "admin-remove-legacy", admin, label: "倉庫邀請碼" });
check("removing it again → 404", r.status === 404);
r = await accessReq({ action: "admin-remove-legacy", admin, label: "管理碼" });
check("only old invite labels can be removed (not 管理碼)", r.status === 404 && !!code("管理碼"));
tab("設定").grid.find((x) => x[0] === "團購邀請碼")[1] = "";
forgetCache();
check("old fixed code blanked in the sheet → dead too", (await get("?invite=oldfixedcode567")).status === 404);
await O.page.reload();
await O.page.waitForSelector(".inv");
check("…and the 舊邀請碼 section goes away", await O.page.locator("#legacyBox").isHidden());

// 清走過咗期／用完嘅: one used-up + one expired link go, the working one stays
{
  const once = await mkInvite(["stock"], { uses: 1 });
  await accessReq({ action: "register", invite: once, name: "用完" });
  const old = await mkInvite(["groupbuy"]);
  tab("邀請").grid.find((x) => x[0] === old)[5] = "2020-01-01 00:00";
  forgetCache();
  await O.page.reload();
  await O.page.waitForSelector("#cleanup:not([hidden])");
  check("清走 button counts the dead links", (await O.page.innerText("#cleanup")).includes("2 條"));
  await O.page.click("#cleanup");
  await O.page.waitForSelector("#cleanup", { state: "hidden" });
  const left = tab("邀請").grid.slice(1).map((x) => x[0]);
  check("清走 deletes only expired / used-up rows", left.length === 1 && left[0] === inv.both && (await O.page.locator("#list .inv").count()) === 1, JSON.stringify(left));
  r = await accessReq({ action: "admin-cleanup", admin });
  check("nothing left to clear → removed 0", (await r.json()).removed === 0);
}

// 管理碼 blanked → 管理 page closed (and not re-created)
tab("設定").grid.find((x) => x[0] === "管理碼")[1] = "";
forgetCache();
check("管理碼 blanked → dead page", (await get(`?admin=${admin}`)).status === 404 && (await accessReq({ action: "admin-list", admin: "" })).status === 404);
check("…and not re-created", (await accessReq({ action: "status", key: fangKey })).status === 200 && tab("設定").grid.filter((x) => x[0] === "管理碼").length === 1);

// a 鑰匙簿 from before the 管理 page: no 邀請 tab, no 管理碼 row → both added
{
  const s = win.__ss[ACCESS];
  s.tabs = s.tabs.filter((t) => t.title !== "邀請");
  tab("設定").grid = tab("設定").grid.filter((x) => x[0] !== "管理碼");
  forgetCache();
  r = await accessReq({ action: "status", key: fangKey });
  const newAdmin = code("管理碼");
  check("old 鑰匙簿: 邀請 tab + 管理碼 row added, people untouched", r.status === 200 && tab("邀請")?.grid[0][0] === "邀請碼" &&
    /^[a-z2-9]{24}$/.test(newAdmin ?? "") && newAdmin !== admin && tab("設定").grid[0][0] === "我自己加嘅一行");
  check("…the new 管理碼 opens the 管理 page", (await get(`?admin=${newAdmin}`)).status === 200);
}

// RS256 (Windows Hello) signatures, checked directly
{
  const { verifyAssertion, newChallenge } = await import("../../api/_passkey.js");
  const { generateKeyPairSync: gen, sign: rsaSign } = await import("node:crypto");
  const kp = gen("rsa", { modulusLength: 2048 });
  const dev = { alg: -257, spki: kp.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const h = sha("rsa-person-key-000000000000");
  const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(newChallenge(h, "get")).toString("base64url"), origin: base }));
  const ad = Buffer.concat([createHash("sha256").update("localhost").digest(), Buffer.from([5, 0, 0, 0, 7])]);
  const sig = rsaSign("sha256", Buffer.concat([ad, createHash("sha256").update(cd).digest()]), kp.privateKey);
  const cred = { clientDataJSON: cd.toString("base64url"), authenticatorData: ad.toString("base64url"), signature: sig.toString("base64url") };
  const site = { origin: base, rpId: "localhost" };
  let ok = true;
  try { verifyAssertion(cred, dev, h, site); } catch { ok = false; }
  let rejected = false;
  try { verifyAssertion({ ...cred, signature: Buffer.from(sig).fill(1, 0, 4).toString("base64url") }, dev, h, site); } catch { rejected = true; }
  let wrongSite = false;
  try { verifyAssertion(cred, dev, h, { origin: "https://evil.example", rpId: "evil.example" }); } catch { wrongSite = true; }
  check("RS256 passkey signature verifies; tampered / other site rejected", ok && rejected && wrongSite);
}

// a 鑰匙簿 from before 閱讀／寫入: ☐ cells. Ticked = 寫入 straight away; the
// cells become the dropdown on the next read.
{
  const oldKey = "o".repeat(32);
  tab("鑰匙").grid.push(["舊人", "TRUE", "FALSE", "倉庫", "2026-11-01 09:00", sha(oldKey)]);
  const n = tab("鑰匙").grid.length;
  forgetCache();
  accessWrites.length = 0;
  r = await accessReq({ action: "status", key: oldKey });
  j = await r.json();
  const row = tab("鑰匙").grid[n - 1];
  const req = accessWrites[0]?.requests ?? [];
  check("old ticked ☐ = 寫入, unticked = none", j.apps.stock.level === "write" && j.apps.groupbuy.level === null, JSON.stringify(j.apps));
  check("old ☐ cells upgraded once: TRUE → 寫入, FALSE → blank, dropdown on each", row[1] === "寫入" && row[2] === "" &&
    req.length >= 2 && req.every((q) => q.updateCells?.rows[0].values[0].dataValidation?.condition?.type === "ONE_OF_LIST") &&
    !tab("鑰匙").grid.slice(1).some((x) => /^(TRUE|FALSE)$/.test(x[1]) || /^(TRUE|FALSE)$/.test(x[2]) || /^(TRUE|FALSE)$/.test(x[6])), JSON.stringify(row));
  forgetCache();
  accessWrites.length = 0;
  await accessReq({ action: "status", key: oldKey });
  check("…and not again", accessWrites.length === 0);
}

// Google's per-minute quota hit: a clear message, not Google's raw text
rateLimited = true;
forgetCache();
r = await accessReq({ action: "status", key: fangKey });
j = await r.json();
check("rate limit: access api → 429 + 等一分鐘", r.status === 429 && j.error.code === "rate_limited" && j.error.message.includes("等一分鐘") && !j.error.message.includes("Quota"), JSON.stringify(j));
r = await accessReq({ action: "status", key: fangKey }, { cookie: "lang=en" });
check("…in English too", (await r.json()).error.message.startsWith("Google Sheets' per-minute limit"));
r = await sheetsReq({ "x-app-key": fangKey }, { app: "stock", tool: "get_values", input: { spreadsheetId: WH, range: "Sheet1!A1:B2" } });
j = await r.json();
check("rate limit: sheets api → 429 rate_limited, friendly", r.status === 429 && j.error.code === "rate_limited" && j.error.message.includes("等一分鐘"), JSON.stringify(j));
{
  const newAdmin = code("管理碼");
  rateLimited = false;
  await get(`?admin=${newAdmin}`); // page itself loads (cache now warm)…
  const P = await O.ctx.newPage();
  await P.goto(`${base}/?admin=${newAdmin}`);
  rateLimited = true;
  forgetCache();
  await P.evaluate(() => load());
  await P.waitForFunction(() => document.getElementById("listErr").textContent.length > 0);
  check("管理 page: list shows the 等一分鐘 message", (await P.innerText("#listErr")).includes("等一分鐘"));
  rateLimited = false;
  await P.close();
}

check("no page errors", errs.length === 0, JSON.stringify(errs));
check("google calls happened", calls.some((c) => c.endsWith(":batchUpdate")), calls.length + " calls");
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
