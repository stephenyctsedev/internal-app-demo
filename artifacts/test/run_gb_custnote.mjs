// 團購 備註篩選（客人備註／員工備註）+ customer note box. Run after
// `node build.mjs groupbuy 團購記錄`:  cd test && node run_gb_custnote.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const mock = readFileSync(here("mock.js"), "utf8");
const url = "file://" + here("../dist/groupbuy.html");
const GB = "DEMO_GROUPBUY_SHEET_ID";
const shots = process.env.SHOTS || "";

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " " + extra}`);
  if (!ok) failed++;
};

const browser = await chromium.launch();
for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, colorScheme: scheme, deviceScaleFactor: shots ? 2 : 1 });
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.addInitScript(mock);
  // order #1 gets a staff note (column J); #3 already has a customer note
  await page.addInitScript((id) => (window.__ss[id].tabs[1].grid[1][9] = "遲啲嚟"), GB);
  await page.goto(url);
  await page.waitForSelector("text=#1", { timeout: 8000 });
  const nos = async () =>
    (await page.locator("li.rounded-2xl").allInnerTexts()).map((c) => c.match(/#(\d+)/)?.[1]).join(",");
  const cust = page.locator('[aria-label="按備註篩選"] button', { hasText: "客人備註" });
  const staff = page.locator('[aria-label="按備註篩選"] button', { hasText: "員工備註" });
  const card3 = await page.locator("li.rounded-2xl", { hasText: "#3" }).innerText();

  if (scheme === "light") {
    check("short labels + counts", (await cust.innerText()).replace(/\s+/g, "") === "💬客人備註1" && (await staff.innerText()).replace(/\s+/g, "") === "✎員工備註1",
      (await cust.innerText()) + " | " + (await staff.innerText()));
    check("note box on card #3", /客人備註\s*\n\s*204/.test(card3), card3);
  }
  if (shots) await page.screenshot({ path: `${shots}/gb-${scheme}-all.png`, fullPage: true });

  await cust.click();
  check(`${scheme}: customer note filter → #3`, (await nos()) === "3", await nos());
  await cust.click();
  await staff.click();
  check(`${scheme}: staff note filter → #1`, (await nos()) === "1", await nos());
  await cust.click();
  check(`${scheme}: both on = either note`, (await nos()) === "1,3", await nos());
  if (shots) await page.screenshot({ path: `${shots}/gb-${scheme}-filtered.png`, fullPage: true });

  if (scheme === "light") {
    await page.click('[role=group][aria-label="篩選狀態"] button:has-text("已領取")');
    check("AND with status", (await nos()) === "", await nos());
    await page.click("text=清除搜尋同篩選");
    check("clear resets note filters", (await nos()) === "1,2,3" &&
      (await cust.getAttribute("aria-pressed")) === "false" && (await staff.getAttribute("aria-pressed")) === "false");
  } else {
    await cust.click();
    await staff.click();
    check(`${scheme}: toggles off shows all`, (await nos()) === "1,2,3", await nos());
  }
  check(`${scheme}: no page errors`, errs.length === 0, errs.join("; "));
  await page.close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
