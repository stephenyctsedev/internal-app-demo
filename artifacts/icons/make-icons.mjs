// Draws the web-app icons (three apps, the owner's 管理 page and each person's
// 我的鑰匙 page) and renders them to PNG, plus the iPhone launch screens.
//   node artifacts/icons/make-icons.mjs   → public/icons/{stock,groupbuy,orderslip,admin,key}{.svg,-180.png,-192.png,-512.png,.webmanifest}
//                                           public/icons/splash/*.png (see api/_splash.js)
// Square, full-bleed artwork (iOS / Android round the corners themselves);
// the drawing stays inside the central 80% so "maskable" crops are safe.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SPLASH_BG, SPLASH_SIZES, splashFile } from "../../api/_splash.js";

const require = createRequire(import.meta.url);
const OUT = new URL("../../public/icons/", import.meta.url).pathname;
mkdirSync(`${OUT}splash/`, { recursive: true });

export const ICONS = {
  // 倉庫存貨: orange (app accent #ea580c), a shelf rack holding boxes.
  stock: {
    name: "倉庫存貨",
    short: "倉庫",
    color: "#ea580c",
    svg: (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" ${rounded ? 'rx="112"' : ""} fill="#ea580c"/>
<g fill="#fff">
  <rect x="150" y="150" width="84" height="76" rx="8"/>
  <rect x="248" y="122" width="112" height="104" rx="8"/>
  <rect x="150" y="282" width="128" height="94" rx="8"/>
  <rect x="292" y="314" width="70" height="62" rx="8"/>
</g>
<g fill="#c2410c">
  <rect x="180" y="150" width="24" height="26" rx="3"/>
  <rect x="292" y="122" width="24" height="30" rx="3"/>
  <rect x="202" y="282" width="24" height="28" rx="3"/>
</g>
<g stroke="#fff" stroke-width="24" stroke-linecap="round" fill="none">
  <path d="M122 104v304M390 104v304"/>
  <path d="M122 240h268M122 390h268"/>
</g>
</svg>`,
  },
  // 團購記錄: green (app accent #177245), a shopping bag ticked "picked up".
  groupbuy: {
    name: "團購記錄",
    short: "團購",
    color: "#177245",
    svg: (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" ${rounded ? 'rx="112"' : ""} fill="#177245"/>
<path d="M196 196v-26a60 60 0 0 1 120 0v26" fill="none" stroke="#fff" stroke-width="26" stroke-linecap="round"/>
<path d="M138 196h236l-14 196a22 22 0 0 1-22 20H174a22 22 0 0 1-22-20z" fill="#fff" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>
<path d="M200 306l40 40 76-82" fill="none" stroke="#177245" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`,
  },
  // 落貨記錄: blue (app accent #2563eb), a clipboard order slip with
  // rows and a tick — the paper order form, checked off as it arrives.
  orderslip: {
    name: "落貨記錄",
    short: "落貨",
    color: "#2563eb",
    svg: (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" ${rounded ? 'rx="112"' : ""} fill="#2563eb"/>
<rect x="146" y="96" width="220" height="320" rx="20" fill="#fff"/>
<rect x="206" y="72" width="100" height="48" rx="24" fill="#1d4ed8"/>
<g stroke="#2563eb" stroke-width="20" stroke-linecap="round" fill="none">
  <path d="M182 172h148"/>
  <path d="M182 228h148"/>
  <path d="M182 284h92"/>
</g>
<path d="M182 348l26 26 56-60" fill="none" stroke="#2563eb" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`,
  },
  // 管理頁 (invite links): indigo, a key with an amber "+" badge — "give
  // someone a key". Not an app colour, so it never looks like 倉庫 / 團購.
  admin: {
    name: "邀請連結",
    short: "邀請",
    color: "#33407a",
    svg: (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" ${rounded ? 'rx="112"' : ""} fill="#33407a"/>
<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="186" cy="214" r="70" stroke-width="36"/>
  <path d="M236 264l150 150" stroke-width="40"/>
  <path d="M330 358l34-34M372 400l30-30" stroke-width="34"/>
</g>
<circle cx="370" cy="146" r="78" fill="#33407a"/>
<circle cx="370" cy="146" r="62" fill="#f5b301"/>
<path d="M370 116v60M340 146h60" stroke="#33407a" stroke-width="22" stroke-linecap="round"/>
</svg>`,
  },
  // 我的鑰匙 (a person's own key page): deep teal, a gold key with a white
  // Face ID-style check badge — "my key, unlocked on this phone". Gold on
  // teal so it never looks like the owner's indigo 邀請 icon.
  key: {
    name: "我的鑰匙",
    short: "鑰匙",
    color: "#0f5e5a",
    svg: (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" ${rounded ? 'rx="112"' : ""} fill="#0f5e5a"/>
<g fill="none" stroke="#f5b301" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="176" cy="196" r="66" stroke-width="44"/>
  <path d="M226 246l148 148" stroke-width="44"/>
  <path d="M318 338l40-40M362 382l34-34" stroke-width="36"/>
</g>
<circle cx="176" cy="196" r="20" fill="#f5b301"/>
<circle cx="370" cy="150" r="80" fill="#0f5e5a"/>
<circle cx="370" cy="150" r="64" fill="#fff"/>
<path d="M340 152l20 20 40-42" fill="none" stroke="#0f5e5a" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`,
  },
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, { svg, color, ...app }] of Object.entries(ICONS)) {
    writeFileSync(`${OUT}${name}.svg`, svg(true)); // browser-tab favicon: rounded
    // No start_url on purpose: it then defaults to the page's own URL, so a
    // home-screen shortcut keeps that link's ?app= & ?key=.
    writeFileSync(
      `${OUT}${name}.webmanifest`,
      JSON.stringify(
        {
          name: app.name,
          short_name: app.short,
          display: "standalone",
          theme_color: color,
          background_color: "#ffffff",
          icons: [
            { src: `${name}-192.png`, sizes: "192x192", type: "image/png", purpose: "any maskable" },
            { src: `${name}-512.png`, sizes: "512x512", type: "image/png", purpose: "any maskable" },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    for (const size of [180, 192, 512]) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg(false)}`,
      );
      await page.locator("svg").screenshot({ path: `${OUT}${name}-${size}.png`, omitBackground: true });
    }
    // Launch screens: the rounded icon (same size and spot as the page's
    // own loading splash, see build.mjs) on the page background.
    for (const theme of ["light", "dark"]) {
      for (const s of SPLASH_SIZES) {
        const [w, h, r] = s;
        await page.setViewportSize({ width: w * r, height: h * r });
        const icon = 96 * r;
        await page.setContent(
          `<style>html,body{margin:0;width:100%;height:100%;background:${SPLASH_BG[name][theme]}}
body{display:grid;place-items:center}svg{display:block;width:${icon}px;height:${icon}px}</style>${svg(true)}`,
        );
        await page.screenshot({ path: `${OUT}splash/${splashFile(name, s, theme)}` });
      }
    }
  }
  await browser.close();
  // Chromium's PNGs are big (~80 KB a launch screen); flat colours fit a
  // 256-colour palette, ~13 KB. Needs Python + Pillow; skipped without.
  try {
    execFileSync("python3", ["-c", `
import glob, sys
from PIL import Image
for f in glob.glob(sys.argv[1] + "*.png"):
    Image.open(f).convert("RGB").quantize(256, Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)
`, `${OUT}splash/`], { stdio: "inherit" });
  } catch {
    console.warn("splash PNGs left uncompressed (python3 + Pillow not found)");
  }
  console.log("icons →", OUT);
}
