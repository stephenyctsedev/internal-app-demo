// GET /?app=stock|orderslip|groupbuy&key=… → the app page, only if this
//     person is set to 閱讀／寫入 for that app in 鑰匙 AND this device's
//     passkey session is ticked in 裝置. The page is told which (<meta>
//     tags), so a 閱讀 person sees no editing buttons; api/sheets.js
//     enforces it. 倉庫 and 落貨 are ONE page (PAGES.stock) with a section
//     each: ?app=stock and ?app=orderslip both open it (on that section)
//     for anyone set to either, and it shows only the sections they have.
// GET /?key=…    (or anything short of that) → 我的鑰匙 page, which
//     registers / unlocks this device with a passkey.
// GET /?invite=… → the 申請 form for the app(s) that invite link covers.
// GET /?admin=…  → the owner's 管理 page (管理碼 in 設定): pick apps → a new
//     invite link to share; see / stop existing links.
// Anything else → the text-free dead page.
import { APPS, appsOnPage, securityHeaders } from "./_lib.js";
import { deviceState, devicesOf, findInvite, findUser, isAdmin } from "./_access.js";
import { newChallenge, siteOf } from "./_passkey.js";
import { adminPage, inAppOf, invitePage, keyPage } from "./_ui.js";
import { langOf } from "./_i18n.js";
import { PAGES } from "./_pages.js";

// Error page: no text at all (no title, no words) — only a picture of a
// dead web page, so it gives away nothing about keys or apps.
const DEAD_PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" /><meta name="robots" content="noindex, nofollow" />
<title>\u200b</title>
<style>:root{color-scheme:light dark;--bg:#f4f4f2;--card:#fff;--line:#c9c9c3;--ink:#8a8a84;--bar:#e6e6e1}
@media (prefers-color-scheme:dark){:root{--bg:#151514;--card:#1f1f1d;--line:#3d3d3a;--ink:#7d7d77;--bar:#2a2a28}}
html,body{margin:0;height:100%;background:var(--bg)}
body{display:grid;place-items:center;padding:16px;box-sizing:border-box}
svg{width:min(320px,80vw);height:auto}</style></head>
<body><svg viewBox="0 0 240 190" aria-hidden="true" focusable="false" fill="none" stroke-linecap="round" stroke-linejoin="round">
<rect x="10" y="10" width="220" height="160" rx="14" fill="var(--card)" stroke="var(--line)" stroke-width="4"/>
<path d="M10 46h220" stroke="var(--line)" stroke-width="4"/>
<circle cx="32" cy="28" r="5" fill="var(--line)"/><circle cx="50" cy="28" r="5" fill="var(--line)"/><circle cx="68" cy="28" r="5" fill="var(--line)"/>
<rect x="88" y="21" width="124" height="14" rx="7" fill="var(--bar)"/>
<g stroke="var(--ink)" stroke-width="6"><path d="M78 80l20 20M98 80l-20 20M142 80l20 20M162 80l-20 20"/>
<path d="M88 140c10-12 54-12 64 0"/></g>
<path d="M196 46l-10 22 14 10-12 20 10 14-8 18" stroke="var(--line)" stroke-width="3"/>
</svg></body></html>`;

/** The built page + <meta name="app-access" content="read|write"> (read by
 *  artifacts/shared/access.ts) — for a page that holds one app. */
export const withLevel = (page, level) =>
  page.replace("</head>", `<meta name="app-access" content="${level === "write" ? "write" : "read"}" />\n</head>`);

/** A page that holds several apps (倉庫 + 落貨): one tag per app,
 *  <meta name="app-access-<app>" content="read|write|none">. */
export const withLevels = (page, apps, levels) =>
  page.replace(
    "</head>",
    apps.map((a) => `<meta name="app-access-${a}" content="${levels[a] === "write" ? "write" : levels[a] === "read" ? "read" : "none"}" />\n`).join("") + "</head>",
  );

/** The page ?app= opens for this person, or null if they have none of
 *  the apps on it. */
export function pageFor(app, levels) {
  const page = APPS[app].page;
  const apps = appsOnPage(page);
  if (!apps.some((a) => levels[a])) return null;
  return apps.length > 1 ? withLevels(PAGES[page], apps, levels) : withLevel(PAGES[page], levels[app]);
}

async function route(q, req) {
  const app = q.get("app");
  const key = q.get("key") ?? "";
  if (q.has("admin")) {
    const ok = !app && !key && !q.has("invite") && (await isAdmin(q.get("admin")));
    return ok ? [200, adminPage(langOf(req))] : null;
  }
  if (q.has("invite")) {
    const inv = !app && !key ? await findInvite(q.get("invite")) : null;
    return inv ? [200, invitePage(inv.apps, langOf(req), inAppOf(req))] : null;
  }
  if (app !== null && !Object.hasOwn(APPS, app)) return null;
  const user = await findUser(key);
  if (!user) return null;
  const device = await deviceState(user, req.headers.cookie);
  const page = app && device === "approved" ? pageFor(app, user.level) : null;
  if (page) return [200, page];
  const site = siteOf(req);
  const creds = (await devicesOf(user)).map((d) => d.credId);
  const passkey = {
    rpId: site.rpId,
    create: Buffer.from(newChallenge(user.hash, "create")).toString("base64url"),
    get: Buffer.from(newChallenge(user.hash, "get")).toString("base64url"),
    userId: Buffer.from(user.hash.slice(0, 32), "hex").toString("base64url"),
    creds,
  };
  return [200, keyPage(user, key, device, passkey, langOf(req), inAppOf(req))];
}

export default async function handler(req, res) {
  securityHeaders(res);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const q = new URL(req.url, "http://localhost").searchParams;
  // Blank / wrong app, key or invite all get the SAME page: no text, just
  // the dead-page picture, so it never says what was wrong.
  let page = null;
  let status = 404;
  try {
    page = await route(q, req);
  } catch (e) {
    console.error(e); // e.g. 鑰匙簿 unreachable: still say nothing
    status = 503;
  }
  if (page) [res.statusCode, page] = page;
  else res.statusCode = status;
  res.end(page ?? DEAD_PAGE);
}
