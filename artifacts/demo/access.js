// Portfolio demo of the key flow (`__DEMO__` site): the owner's invite-links
// page (管理), the request form (申請) and the person's key page (我的鑰匙).
// It runs the real page code from api/_ui.js in the browser and answers
// POST /api/access from localStorage instead of the key book Sheet, so the
// pages behave as they do on the server. Bundled by build-demo.mjs into
// docs/invites.html, docs/invite.html and docs/key.html. Nothing leaves the
// browser: no Google, no emails.
//
// Left out on purpose: the passkey (Face ID / fingerprint) step. Applying
// adds this browser to the person's devices as if it had been registered,
// waiting for approval. The owner approves on the admin page's Approve tab
// (as in the real app), or with a shortcut button on the demo key page.
// 落貨 (order slips) is its own permission, shown as a part of 倉庫, as on
// the server; 免 Passkey works as there too (no device needed until then).
import { adminPage, invitePage, keyPage } from "../../api/_ui.js";
import { langScript, langToggle, localize } from "../../api/_i18n.js";

const STORE = "demo-access-v3";
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const APP_IDS = ["stock", "groupbuy", "orderslip"];
const APP_PAGE = { stock: "warehouse.html", groupbuy: "groupbuy.html", orderslip: "warehouse.html#orders" };
const NO_PASSKEY_DAYS = [7, 30, 90];

// Same rules as api/_access.js (Winnipeg time = fixed UTC−5; codes without
// 0/o/1/l/i).
const winnipegAt = (ms) => new Date(ms - 5 * HOUR).toISOString().slice(0, 16).replace("T", " ");
const ABC = "23456789abcdefghjkmnpqrstuvwxyz";
const randomCode = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ABC[b % ABC.length]).join("");
const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
/** Same labels as deviceLabel() in api/_access.js. */
function deviceLabel(ua = navigator.userAgent) {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Macintosh/.test(ua) ? (/Mobile/.test(ua) ? "iPad" : "Mac") : /Windows/.test(ua) ? "Windows"
    : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "裝置";
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const br = standalone ? "主畫面 app" : /Edg/.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung"
    : /CriOS|Chrome/.test(ua) ? "Chrome" : /FxiOS|Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "瀏覽器";
  return `${os} · ${br}`;
}
/** 免 Passkey: an end time still to come (same rule as api/_access.js). */
const noPasskey = (u) => !!u.noPasskeyUntil && u.noPasskeyUntil > winnipegAt(Date.now());
const inviteState = (i, now = winnipegAt(Date.now())) =>
  i.expires && i.expires <= now ? "expired" : i.max !== null && i.used >= i.max ? "used" : "ok";

const lang = (() => {
  try {
    const v = localStorage.getItem("lang");
    if (v === "zh" || v === "en") return v;
  } catch {
    // storage blocked
  }
  return "en";
})();
const L = (zh, en) => (lang === "en" ? en : zh);

// --- the demo key book --------------------------------------------------------

/** Sample 邀請 rows (oldest first, like the tab), one old fixed code, and
 *  sample people (鑰匙 rows, oldest first) with their 裝置 rows: two are
 *  waiting, so the Approve tab has something to do, and the shared
 *  warehouse PC is on 免 Passkey. All names are made up. */
function seed() {
  const now = Date.now();
  const at = (h) => winnipegAt(now + h * HOUR);
  const flags = (stock, groupbuy, orderslip) => ({ stock, groupbuy, orderslip });
  const device = (label, h, ok) => ({ id: randomCode(22), label, at: at(h), ok });
  const person = (name, h, requested, level, devices, noPasskeyUntil = "") => ({ key: randomCode(32), id: randomHex(32), name, asked: at(h), requested, level, noPasskeyUntil, devices });
  return {
    invites: [
      { code: "k7m2p9qr4tvx8wza", apps: ["groupbuy"], note: "Pickup helper", created: at(-9 * 24), expires: at(-2 * 24), max: 1, used: 0 },
      { code: "h3n8c5ue2jw9sb6f", apps: ["stock", "orderslip"], note: "Ka Yan", created: at(-5 * 24), expires: at(2 * 24), max: 1, used: 1 },
      { code: "r4d7y2qg9mxa5kte", apps: ["stock", "groupbuy"], note: "Weekend counter staff", created: at(-3 * 24), expires: at(27 * 24), max: 5, used: 2 },
      { code: "w9t3e6vb2pz8hn4c", apps: ["stock"], note: "New packer", created: at(-2), expires: at(7 * 24 - 2), max: 1, used: 0 },
    ],
    legacy: [{ label: "倉庫邀請碼", apps: ["stock"], code: "s8f2k6x4q9ma3e7d" }],
    users: [
      person("Warehouse PC", -20 * 24, flags(true, false, true), flags("write", null, "read"), [], at(23 * 24)),
      person("Mei", -3 * 24, flags(true, true, true), flags("write", "read", "write"), [device("iPhone · Safari", -3 * 24 + 1, true), device("iPhone · 主畫面 app", -3 * 24 + 2, true)]),
      person("Tony", -2 * 24, flags(false, true, false), flags(null, "read", null), [device("Android · Chrome", -2 * 24 + 1, true), device("Mac · Chrome", -5, false)]),
      person("Ka Yan", -26, flags(true, false, true), flags(null, null, null), [device("iPhone · Safari", -25, false)]),
    ],
  };
}

let db = null;
function load() {
  if (db) return db;
  try {
    db = JSON.parse(localStorage.getItem(STORE) || "null");
  } catch {
    db = null;
  }
  if (!db || !Array.isArray(db.invites)) {
    db = seed(); // ids are random: keep them, so every tab sees the same ones
    save();
  }
  return db;
}
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify(db));
  } catch {
    // private mode: works for this visit only
  }
}
function reset() {
  try {
    localStorage.removeItem(STORE);
  } catch {
    // ignore
  }
  db = null;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const usable = (code) => {
  if (typeof code !== "string" || !code) return null;
  const d = load();
  return d.invites.find((i) => i.code === code && inviteState(i) === "ok") ?? d.legacy.find((i) => i.code === code) ?? null;
};
const userOf = (key) => {
  const u = typeof key === "string" && key ? load().users.find((x) => x.key === key) : null;
  if (!u) throw new HttpError(404, "not found");
  return u;
};
const okOf = (u) => Object.fromEntries(APP_IDS.map((a) => [a, !!u.level[a]]));
/** This browser's state on the key page: any approved device counts (the
 *  demo has no passkey to tell them apart); 免 Passkey needs none. */
const deviceStateOf = (u) => (noPasskey(u) || u.devices.some((d) => d.ok) ? "approved" : u.devices.length ? "pending" : "none");

/** Same answer as peopleOf() in api/_access.js: newest first, devices newest
 *  first, `pending` = asked for an app that isn't set, or a device waits. */
const peopleOf = () =>
  load()
    .users.map((u) => ({
      id: u.id,
      name: u.name,
      asked: u.asked,
      requested: u.requested,
      level: u.level,
      noPasskey: noPasskey(u),
      noPasskeyUntil: u.noPasskeyUntil,
      devices: u.devices.map(({ id, label, at, ok }) => ({ id, label, at, ok })).reverse(),
      pending: APP_IDS.some((a) => u.requested[a] && !u.level[a]) || (!noPasskey(u) && u.devices.some((d) => !d.ok)),
    }))
    .reverse();
const personOf = (id) => {
  const u = typeof id === "string" && id ? load().users.find((x) => x.id === id) : null;
  if (!u) throw new HttpError(404, "搵唔到呢個人，可能已經喺鑰匙簿刪咗。");
  return u;
};
const deviceOf = (id) => {
  for (const u of load().users) {
    const d = typeof id === "string" && id ? u.devices.find((x) => x.id === id) : null;
    if (d) return { u, d };
  }
  throw new HttpError(404, "搵唔到呢部裝置，可能已經喺鑰匙簿刪咗。");
};

/** The demo /api/access: same actions, answers and messages as api/access.js. */
function handle(b) {
  const d = load();
  switch (b.action) {
    case "admin-list": {
      const now = winnipegAt(Date.now());
      return {
        invites: d.invites.map(({ code, apps, note, created, expires, max, used }) => ({ code, apps, note, created, expires, max, used, state: inviteState({ expires, max, used }, now) })).reverse(),
        legacy: d.legacy.map(({ label, apps }) => ({ label, apps })),
        people: peopleOf(),
      };
    }
    case "admin-people":
      return { people: peopleOf() };
    case "admin-set-level": {
      const want = b.level ?? null;
      if (!APP_IDS.includes(b.app) || !(want === null || want === "read" || want === "write")) throw new HttpError(400, "揀唔啱。");
      personOf(b.user).level[b.app] = want;
      save();
      return { people: peopleOf() };
    }
    case "admin-no-passkey": {
      const days = b.days === null || b.days === undefined ? 0 : b.days;
      if (!(days === 0 || NO_PASSKEY_DAYS.includes(days))) throw new HttpError(400, "揀唔啱。");
      personOf(b.user).noPasskeyUntil = days ? winnipegAt(Date.now() + days * DAY) : "";
      save();
      return { people: peopleOf() };
    }
    case "admin-device": {
      deviceOf(b.device).d.ok = b.ok === true;
      save();
      return { people: peopleOf() };
    }
    case "admin-remove-device": {
      const { u, d: dev } = deviceOf(b.device);
      u.devices.splice(u.devices.indexOf(dev), 1);
      save();
      return { people: peopleOf() };
    }
    case "admin-remove-person": {
      const u = personOf(b.user);
      d.users.splice(d.users.indexOf(u), 1);
      save();
      return { people: peopleOf() };
    }
    case "admin-create": {
      const apps = APP_IDS.filter((a) => Array.isArray(b.apps) && b.apps.includes(a));
      if (!apps.length) throw new HttpError(400, "最少揀一個 app。");
      const whole = (v, max) => (v === null || v === undefined || v === "" ? null : Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= max ? Number(v) : NaN);
      const days = whole(b.days, 3650);
      const uses = whole(b.uses, 1000);
      if (Number.isNaN(days) || Number.isNaN(uses)) throw new HttpError(400, "有效期／次數唔啱。");
      if (d.invites.length >= 300) throw new HttpError(429, "邀請連結太多，請先停用啲舊嘅。");
      const inv = { code: randomCode(16), apps, note: clean(b.note, 40), created: winnipegAt(Date.now()), expires: days ? winnipegAt(Date.now() + days * DAY) : "", max: uses, used: 0 };
      d.invites.push(inv);
      save();
      return { invite: { ...inv, state: "ok" } };
    }
    case "admin-revoke": {
      const n = d.invites.findIndex((i) => i.code === b.code);
      if (n < 0) throw new HttpError(404, "搵唔到呢條連結，可能已經停用咗。");
      d.invites.splice(n, 1);
      save();
      return {};
    }
    case "admin-cleanup": {
      const before = d.invites.length;
      d.invites = d.invites.filter((i) => inviteState(i) === "ok");
      save();
      return { removed: before - d.invites.length };
    }
    case "admin-remove-legacy": {
      const n = d.legacy.findIndex((i) => i.label === b.label);
      if (n < 0) throw new HttpError(404, "搵唔到呢個舊邀請碼，可能已經移除咗。");
      d.legacy.splice(n, 1);
      save();
      return {};
    }
    case "register": {
      const inv = usable(b.invite);
      if (!inv) throw new HttpError(404, "not found");
      const name = clean(b.name, 30);
      if (!name) throw new HttpError(400, "請填你個名。");
      if (d.users.filter((u) => APP_IDS.every((a) => !u.level[a])).length >= 20) throw new HttpError(429, "而家等緊批准嘅申請太多，請直接搵管理員。");
      const flags = (v) => Object.fromEntries(APP_IDS.map((a) => [a, v(a)]));
      const at = winnipegAt(Date.now());
      // The real app registers the device with a passkey on the key page;
      // the demo adds this browser straight away, waiting for approval.
      const user = { key: randomCode(32), id: randomHex(32), name, asked: at, requested: flags((a) => inv.apps.includes(a)), level: flags(() => null), noPasskeyUntil: "", devices: [{ id: randomCode(22), label: deviceLabel(), at, ok: false }] };
      d.users.push(user);
      if (!inv.label) inv.used += 1;
      save();
      return { key: user.key, name };
    }
    case "status": {
      const u = userOf(b.key);
      return { name: u.name, apps: Object.fromEntries(APP_IDS.map((a) => [a, { ok: !!u.level[a], level: u.level[a], requested: u.requested[a] }])), device: deviceStateOf(u) };
    }
    default:
      throw new HttpError(400, "bad request");
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  if (url !== "/api/access") return realFetch(input, init);
  await new Promise((r) => setTimeout(r, 150)); // feel like a network call
  let body = {};
  try {
    body = JSON.parse(init.body || "{}");
  } catch {
    // empty body
  }
  const reply = (status, v) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  db = null; // read the key book again: the admin page may be open in another tab
  try {
    return reply(200, handle(body));
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return reply(e.status, { error: { message: localize(lang, e.message) } });
  }
};

// --- pages ----------------------------------------------------------------------

/** Exact text swap in the server page; fails loudly if _ui.js changed. */
function swap(html, from, to) {
  if (!(from instanceof RegExp ? from.test(html) : html.includes(from))) throw new Error("demo: page changed, can't find " + from);
  return from instanceof RegExp ? html.replace(from, to) : html.split(from).join(to);
}
/** Server paths → this static site's relative ones. The iPhone launch
 *  screens (home-screen apps only) are left out of the demo site. */
const relative = (html) => html.replace(/\n?<link rel="apple-touch-startup-image"[^>]*>/g, "").split('"/icons/').join('"icons/');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const DEMO_STYLE = `
.demo-strip{margin:-24px -16px 18px;padding:7px 16px;border-bottom:1px solid var(--line);background:var(--card);color:var(--mute);font-size:12px;text-align:center;line-height:1.6}
.demo-strip b{color:var(--ink)}.demo-strip a,.demo-strip button{font:inherit;font-weight:400;color:inherit;background:none;border:0;padding:0;margin-left:10px;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.demo-tip{border:1px dashed var(--line);border-radius:12px;padding:10px 12px;margin:12px 0;color:var(--mute);font-size:14px}
.demo-tip p{margin:0}.demo-tip p+p,.demo-tip .acts{margin-top:8px}.demo-tip a{color:inherit}
a.btn.ghost{color:var(--ink);background:transparent;border:1px solid var(--line)}`;

const strip = () => `<div class="demo-strip" role="note"><b>Demo</b> · ${L(
  "示範資料，只儲喺呢個瀏覽器，冇連接 Google Sheet，唔會發電郵",
  "Sample data kept in this browser — no Google Sheet, no emails",
)}<a href="./">${L("返主頁", "All apps")}</a><button type="button" id="demoReset">${L("還原資料", "Reset data")}</button></div>`;
const tip = (...lines) => `<div class="demo-tip" role="note">${lines.map((l) => `<p>${l}</p>`).join("")}</div>`;

/** Demo strip at the top of <main>, an optional note, and the demo CSS. */
function decorate(html, note = "") {
  html = swap(html, "</style>", DEMO_STYLE + "</style>");
  html = swap(html, '<main><div class="top">', `<main>${strip()}<div class="top">`);
  if (!note) return html;
  // After the intro line under the heading, or (admin page: tabs come
  // next) straight after the heading.
  const intro = /<\/h1>\s*<p class="mute">[^]*?<\/p>/;
  return intro.test(html) ? html.replace(intro, (m) => m + note) : swap(html, /<\/h1>/, (m) => m + note);
}

/** Stand-in for the real "blank page" (bad / stopped / used-up link). */
function deadPage(title, text) {
  const page = invitePage([], lang);
  const style = page.match(/<style>[^]*<\/style>/)[0];
  return decorate(`<!DOCTYPE html><html lang="${lang === "en" ? "en" : "zh-HK"}"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" /><title>${esc(title)}</title>${style}</head>
<body><main><div class="top">${langToggle(lang)}</div><h1>${esc(title)}</h1>
<p class="mute">${text}</p>${tip(
    L("真系統入面，呢度係一版完全冇字嘅空白頁，等亂試連結嘅人乜都睇唔到。", "In the real app this is a blank page with no text at all, so anyone trying links learns nothing."),
  )}<p><a class="btn" href="invites.html">${L("去邀請連結頁", "Go to Invite links")}</a></p></main><script>${langScript(lang)}</script></body></html>`);
}

function adminDemo() {
  const sample = load().invites.filter((i) => inviteState(i) === "ok").pop();
  let html = relative(adminPage(lang));
  html = swap(html, 'location.origin+"/?invite="', 'new URL("invite.html",location.href).href+"?invite="');
  // An extra button on the new-link box, so the visitor can follow the link.
  html = swap(html, '<button type="button" id="share" class="ghost" hidden>', `<a class="btn ghost" id="demoOpen" href="#">${L("開啟（示範）", "Open it (demo)")}</a><button type="button" id="share" class="ghost" hidden>`);
  return decorate(
    html,
    tip(
      L(
        "呢頁係老闆自己用嘅（真網址：/?admin=管理碼）。「批准」tab 有兩個示範用家等緊你批；「邀請連結」tab 整一條連結，再撳「開啟（示範）」扮收到 WhatsApp 嘅員工申請，之後返嚟呢度批准佢。",
        "This is the owner's own page (real address: /?admin=&lt;admin code&gt;). The Approve tab has two sample people waiting for you. On Invite links, make a link, then tap “Open it (demo)” to play the staff member who got it on WhatsApp — then come back here to approve them.",
      ),
      sample ? `<a href="invite.html?invite=${sample.code}">${L("或者試下一條示範連結 →", "Or try a sample link →")}</a>` : "",
    ),
  );
}

function inviteDemo() {
  const code = new URLSearchParams(location.search).get("invite") || "";
  const inv = usable(code);
  if (!inv) {
    return deadPage(
      L("連結用唔到", "Link doesn't work"),
      L("呢條邀請連結停用咗、過咗期、用完咗，或者打錯咗。", "This invite link was stopped, has expired, is used up, or was mistyped."),
    );
  }
  let html = relative(invitePage(inv.apps, lang));
  html = swap(html, 'location.replace("/?key="', 'location.replace("key.html?key="');
  return decorate(
    html,
    tip(L("示範：隨便填個名。真系統會即時電郵通知老闆。", "Demo: any name will do. In the real app the owner gets an email straight away.")),
  );
}

function keyDemo() {
  const key = new URLSearchParams(location.search).get("key") || "";
  const u = load().users.find((x) => x.key === key);
  if (!u) {
    return deadPage(
      L("鑰匙用唔到", "Key doesn't work"),
      L("示範鑰匙簿入面冇呢條鑰匙（可能還原咗資料）。", "This key isn't in the demo key book (the data may have been reset)."),
    );
  }
  // The owner deleted every device of theirs: the real person registers
  // this device again with Face ID; the demo does it for them.
  if (!u.devices.length) {
    u.devices.push({ id: randomCode(22), label: deviceLabel(), at: winnipegAt(Date.now()), ok: false });
    save();
  }
  const device = deviceStateOf(u);
  const passkey = { rpId: location.hostname, create: "", get: "", userId: "", creds: [] };
  let html = relative(keyPage({ name: u.name, requested: u.requested, level: u.level, ok: okOf(u), noPasskey: noPasskey(u), noPasskeyUntil: u.noPasskeyUntil }, key, device, passkey, lang));
  html = html.replace(/href="\/\?app=(\w+)&amp;key=[^"]*"/g, (_, id) => `href="${APP_PAGE[id]}"`);
  const waiting = device !== "approved" || APP_IDS.some((a) => u.requested[a] && !u.level[a]);
  const note = waiting
    ? tip(
        L(
          "真系統入面，老闆喺管理頁「批准」tab（或者鑰匙簿 Sheet）批准你同呢部裝置，呢頁會自己更新。",
          "In the real app the owner approves you and this device on the admin page's Approve tab (or in the key book Sheet), and this page updates by itself.",
        ) + `</p><p><a href="invites.html#people" target="_blank" rel="noopener">${L("喺新分頁開管理頁扮老闆 →", "Play the owner: open the admin page in a new tab →")}</a></p><div class="acts"><button type="button" id="demoApprove">${L("或者一撳批晒（扮老闆）", "Or approve it all here (as the owner)")}</button></div><p>` +
          L(
            "示範版冇 Face ID／指紋登記：申請嗰陣已經當呢個瀏覽器登記咗。",
            "The demo skips the Face ID / fingerprint (passkey) step: applying counts as registering this browser.",
          ),
      )
    : tip(
        L(
          "批准咗。撳「開啟」用示範版 app（真系統只有喺你登記咗嘅裝置先開到）。",
          "Approved. Tap “Open” to use the demo app (the real one only opens on devices you registered).",
        ),
      );
  return decorate(html, note);
}

// --- mount ------------------------------------------------------------------------

/** Swap this page for the rendered one and run its scripts. */
function mount(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  document.documentElement.lang = doc.documentElement.lang;
  document.head.replaceChildren(...doc.head.childNodes);
  document.body.replaceChildren(...doc.body.childNodes);
  for (const old of document.body.querySelectorAll("script")) {
    const s = document.createElement("script");
    s.textContent = old.textContent;
    old.replaceWith(s);
  }
  document.getElementById("demoReset")?.addEventListener("click", () => {
    if (!confirm(L("將示範邀請連結、用家同申請還原做最初嘅樣？", "Reset the sample invite links, people and requests to how they started?"))) return;
    reset();
    location.reload();
  });
  const open = document.getElementById("demoOpen");
  open?.addEventListener("click", (e) => {
    e.preventDefault();
    const link = document.getElementById("link").value;
    if (link) location.href = link;
  });
  document.getElementById("demoApprove")?.addEventListener("click", () => {
    const u = userOf(new URLSearchParams(location.search).get("key"));
    for (const a of APP_IDS) if (u.requested[a] && !u.level[a]) u.level[a] = "write";
    for (const d of u.devices) d.ok = true;
    save();
    location.reload();
  });
}

const page = document.currentScript?.dataset.page;
mount({ invites: adminDemo, invite: inviteDemo, key: keyDemo }[page]());
