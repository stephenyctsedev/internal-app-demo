// 團購「只睇有客人備註」filter + customer note box. Run after
// `node build.mjs groupbuy 團購記錄`:  cd test && node run_gb_custnote.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const mock = readFileSync(here("mock.js"), "utf8");
const url = "file://" + here("../dist/groupbuy.html");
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
  await page.goto(url);
  await page.waitForSelector("text=#1", { timeout: 8000 });
  const cards = () => page.locator("li.rounded-2xl").allInnerTexts();
  const btn = page.locator("button", { hasText: "只睇有客人備註" });

  if (scheme === "light") {
    check("toggle shows count", (await btn.innerText()).includes("1 單"), await btn.innerText());
    check("note box on card #3", (await page.locator("li.rounded-2xl", { hasText: "#3" }).innerText()).match(/客人備註\s*\n\s*204/), await page.locator("li.rounded-2xl", { hasText: "#3" }).innerText());
    check("no note box on #1", !(await page.locator("li.rounded-2xl", { hasText: "#1" }).innerText()).includes("客人備註"));
  }
  if (shots) await page.screenshot({ path: `${shots}/gb-${scheme}-all.png`, fullPage: true });
  await btn.click();
  if (scheme === "light") {
    const c = await cards();
    check("filter on: only #3", c.length === 1 && c[0].includes("#3"), JSON.stringify(c));
    check("aria-pressed", (await btn.getAttribute("aria-pressed")) === "true");
    // combine with status filter: #3 is unpicked, so 已領取 → empty
    await page.click('[role=group] button:has-text("已領取")');
    check("AND with status", (await cards()).length === 0);
    await page.click("text=清除搜尋同篩選");
    check("clear resets note filter", (await cards()).length === 3 && (await btn.getAttribute("aria-pressed")) === "false");
    await btn.click();
  }
  if (shots) await page.screenshot({ path: `${shots}/gb-${scheme}-filtered.png`, fullPage: true });
  await btn.click();
  check(`${scheme}: toggle off shows all`, (await cards()).length === 3);
  check(`${scheme}: no page errors`, errs.length === 0, errs.join("; "));
  await page.close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
