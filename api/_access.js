// Per-person keys, approved by the owner in a private Google Sheet (鑰匙簿).
//
// Sheet = env ACCESS_SHEET_ID, shared only with the owner + the service
// account. Four tabs (created on first use if missing):
//   鑰匙  A 名 · B 倉庫 ▾ · C 團購 ▾ · D 申請 · E 申請時間 · F Key 指紋 · G 落貨 ▾
//         · H 免 Passkey 到期
//         (B / C / G: blank = no access · 閱讀 = read only · 寫入 = read + write;
//          H a time "YYYY-MM-DD HH:mm" (Winnipeg) still in the future = this
//          person's key opens the apps on ANY device, no passkey, until then
//          — see accessLevel. Blank / past / old rows = passkey as usual. A
//          ☑ tick (the first version of 免 Passkey, or ticked by hand) is
//          turned into "now + 30 days" on the next read.)
//   裝置  A 名 · B 批准 ☐ · C 裝置 · D 登記時間 · E Key 指紋 · F Passkey ID · G 算法 · H 公鑰
//   邀請  one row per invite link, made on the 管理 page (/?admin=…):
//         A 邀請碼 · B 倉庫 ☐ · C 團購 ☐ · D 畀邊個 · E 建立時間 · F 到期
//         · G 可用次數 (blank = no limit) · H 已用 · I 落貨 ☐. Delete the row = link dead.
//   The 落貨 column was added at the END of each tab (G / I), and 免 Passkey
//   after it (鑰匙 H), so no existing column ever moved; old rows read
//   blank there = no access / passkey needed.
//   設定  A label · B value, found by the label in column A:
//         管理碼 → the 管理 page's code (blank = page closed). Sheets from
//         before the 管理 page also have 倉庫邀請碼 / 團購邀請碼 /
//         倉庫＋團購邀請碼 rows: those old fixed codes still work until blanked.
// The owner decides the apps: the invite link a person got sets what they
// ask for (they can't pick). Picking 閱讀 / 寫入 in B / C / G approves that
// person for that app — the owner may approve an app they never asked for;
// blanking it revokes; deleting the row removes the key entirely. 閱讀 is
// enforced by the server (api/sheets.js refuses every write), not just by
// the page hiding its buttons. Older sheets had ☐ checkboxes there: a
// ticked one counts as 寫入, and loadAccess() turns them into the dropdown
// once (see upgradeLevels). Only SHA-256 fingerprints of
// keys are stored — the key itself is shown once, to its owner.
//
// The key alone opens nothing: each device proves itself with a passkey
// (Face ID / fingerprint / screen lock), gets a row in 裝置, and only works
// once the owner ticks that row. A shared link therefore only lets someone
// *ask* for a device, which emails the owner (as does a new key).
// Exception: a person whose 免 Passkey (鑰匙 H) hasn't expired needs no device
// at all — their key alone opens what B / C / G allow, so their link must not
// be passed on. Meant for the odd person who can't use passkeys, and always
// for a limited time (7 / 30 / 90 days): once H is past, they're back to
// needing a passkey without anyone having to remember to switch it off.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { APPS, HttpError, PAGE_IDS, appsOnPage, sheetsApi } from "./_lib.js";
import { ALGS, cookieName, readCookie, sessionCred } from "./_passkey.js";

export const KEYS_TAB = "鑰匙";
export const SETTINGS_TAB = "設定";
export const DEVICES_TAB = "裝置";
export const INVITES_TAB = "邀請";
const INVITE_HEADER = ["邀請碼", APPS.stock.label, APPS.groupbuy.label, "畀邊個", "建立時間", "到期", "可用次數", "已用", APPS.orderslip.label];
const MAX_INVITES = 300;
export const ADMIN_LABEL = "管理碼";
const DEVICE_HEADER = ["名", "批准", "裝置", "登記時間", "Key 指紋", "Passkey ID", "算法", "公鑰"];
const MAX_DEVICES = 4000;
const MAX_PENDING_DEVICES = 30; // across everyone
const MAX_PENDING_DEVICES_EACH = 3;
/** Old fixed invite rows in 設定 (column A label → which apps that link
 *  asks for). No longer created; still honoured while they hold a code. */
export const LEGACY_INVITES = [
  { label: `${APPS.stock.label}邀請碼`, apps: ["stock"] },
  { label: `${APPS.groupbuy.label}邀請碼`, apps: ["groupbuy"] },
  { label: `${APPS.stock.label}＋${APPS.groupbuy.label}邀請碼`, apps: ["stock", "groupbuy"] },
];
export const NO_PASSKEY_LABEL = "免 Passkey";
/** How long 免 Passkey can be turned on for (days). A ☑ tick in 鑰匙 H gets
 *  NO_PASSKEY_DEFAULT_DAYS. */
export const NO_PASSKEY_DAYS = [7, 30, 90];
export const NO_PASSKEY_DEFAULT_DAYS = 30;
const HEADER = ["名", APPS.stock.label, APPS.groupbuy.label, "申請", "申請時間", "Key 指紋", APPS.orderslip.label, NO_PASSKEY_LABEL];
const COL = { stock: 1, groupbuy: 2, requested: 3, orderslip: 6, noPasskey: 7 }; // 0-based column of each field
/** 0-based columns of the 邀請 tab's app checkboxes (落貨 sits at the end, col I). */
const INVITE_COL = { stock: 1, groupbuy: 2, orderslip: 8 };
const MAX_ROWS = 2000;
const MAX_PENDING = 20; // rows with no app ticked: past this, registration pauses
const CACHE_MS = 30_000;
const MISS_REFRESH_MS = 2_000;
const FRESH_MS = 1_500; // "fresh" still accepts a copy read this recently (same request)

export const accessSheetId = () => process.env.ACCESS_SHEET_ID || "";
export const fingerprint = (key) => createHash("sha256").update(String(key)).digest("hex");
const ticked = (v) => v === true || String(v ?? "").trim().toUpperCase() === "TRUE";

/** The choices in 鑰匙!B / C / G. */
export const LEVELS = { read: "閱讀", write: "寫入" };
/** A 鑰匙!B / C / G cell → "write" | "read" | null. A ticked checkbox (sheets
 *  from before 閱讀／寫入) counts as 寫入, so nobody loses access. */
export function levelOf(v) {
  if (ticked(v)) return "write";
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s.includes("寫") || s.includes("写") || s === "write") return "write";
  if (s.includes("讀") || s.includes("读") || s.includes("閱") || s === "read") return "read";
  return null;
}
/** Still an old checkbox value (TRUE / FALSE), not a 閱讀／寫入 choice. */
const isCheckbox = (v) => typeof v === "boolean" || /^(TRUE|FALSE)$/i.test(String(v ?? "").trim());
const quoted = (tab) => `'${tab.replace(/'/g, "''")}'`;

/** Winnipeg time, fixed UTC−5 (same rule as the group-buy app). */
export const winnipegAt = (ms) => new Date(ms - 5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
export const winnipegNow = () => winnipegAt(Date.now());

function sameSecret(a, b) {
  const x = createHash("sha256").update(String(a ?? "")).digest();
  const y = createHash("sha256").update(String(b ?? "")).digest();
  return timingSafeEqual(x, y);
}

// --- reading -----------------------------------------------------------------

/** 鑰匙!H → when 免 Passkey ends ("YYYY-MM-DD HH:mm", Winnipeg), or "" for
 *  passkey needed. A time we wrote, or a date the owner typed in (counts
 *  from 00:00 that day, i.e. the day before is the last whole day). A ☑
 *  gets the default from now (loadAccess writes that back); anything else
 *  (☐, blank, notes) = "". */
function noPasskeyUntil(v) {
  if (v === false || /^false$/i.test(String(v ?? "").trim())) return "";
  if (ticked(v)) return winnipegAt(Date.now() + NO_PASSKEY_DEFAULT_DAYS * 86400_000);
  const t = sheetTime(v);
  const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/);
  return m ? `${m[1]} ${m[2] ?? "00:00"}` : "";
}

/** A time cell → "YYYY-MM-DD HH:mm". We write text, but if the owner types
 *  a date into the cell Sheets stores a serial number (days since
 *  1899-12-30, wall-clock time), which we turn back into the same text. */
function sheetTime(v) {
  if (typeof v === "number" || /^\d+(\.\d+)?$/.test(String(v ?? "").trim())) {
    const n = Number(v);
    return n > 0 ? new Date(Math.round((n - 25569) * 86400_000)).toISOString().slice(0, 16).replace("T", " ") : "";
  }
  return String(v ?? "").trim();
}

let cache = null; // { at, data }

function parse(rows, deviceRows, settingRows, inviteRows, keyHeader = [], inviteHeader = []) {
  const users = [];
  // H is only 免 Passkey if H1 says so (or is blank, and gets the label —
  // see ensureNewHeaders): an older 鑰匙簿 may use H for the owner's notes.
  const h1 = String(keyHeader[COL.noPasskey] ?? "").trim();
  const npOurs = !h1 || h1 === NO_PASSKEY_LABEL;
  const npTicks = [];
  rows.forEach((r, i) => {
    const hash = String(r[5] ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) return;
    const req = String(r[COL.requested] ?? "");
    users.push({
      row: i + 2, // 1-based sheet row (data starts on row 2)
      name: String(r[0] ?? "").trim(),
      hash,
      asked: sheetTime(r[4]),
      level: { stock: levelOf(r[COL.stock]), groupbuy: levelOf(r[COL.groupbuy]), orderslip: levelOf(r[COL.orderslip]) },
      ok: { stock: !!levelOf(r[COL.stock]), groupbuy: !!levelOf(r[COL.groupbuy]), orderslip: !!levelOf(r[COL.orderslip]) },
      requested: { stock: req.includes(APPS.stock.label), groupbuy: req.includes(APPS.groupbuy.label), orderslip: req.includes(APPS.orderslip.label) },
      // "" = passkey needed. See noPasskeyUntil / the noPasskey getter.
      noPasskeyUntil: npOurs ? noPasskeyUntil(r[COL.noPasskey]) : "",
      /** 免 Passkey right now: H holds a time that hasn't come yet. Worked
       *  out on every check (not when the 鑰匙簿 was read), so it ends on
       *  time even mid-cache. */
      get noPasskey() {
        return !!this.noPasskeyUntil && this.noPasskeyUntil > winnipegNow();
      },
    });
    // A ☑ in H: no end date yet, so give it the default (loadAccess writes
    // it back). Until that write works it still counts from now.
    if (npOurs && ticked(r[COL.noPasskey])) npTicks.push({ row: i + 2, until: users.at(-1).noPasskeyUntil });
  });
  const devices = [];
  deviceRows.forEach((r, i) => {
    const keyHash = String(r[4] ?? "").trim().toLowerCase();
    const credId = String(r[5] ?? "").trim();
    const alg = Number(r[6]);
    const spki = String(r[7] ?? "").trim();
    if (!/^[0-9a-f]{64}$/.test(keyHash) || !credId || !ALGS[alg] || !spki) return;
    devices.push({ row: i + 2, name: String(r[0] ?? "").trim(), ok: ticked(r[1]), label: String(r[2] ?? ""), at: sheetTime(r[3]), keyHash, credId, alg, spki });
  });
  // 設定 values are found by their label in column A, not by row number
  // (first row wins if a label appears twice).
  const codes = new Map();
  const settingRow = new Map(); // label → 1-based row (range starts at A1)
  settingRows.forEach((r, i) => {
    const label = String(r[0] ?? "").trim();
    if (label && !codes.has(label)) {
      codes.set(label, String(r[1] ?? "").trim());
      settingRow.set(label, i + 1);
    }
  });
  const legacy = LEGACY_INVITES.map((i) => ({ apps: i.apps, code: codes.get(i.label) ?? "", legacy: true, label: i.label, row: settingRow.get(i.label) })).filter(
    (i) => i.code,
  );
  const invites = [];
  inviteRows.forEach((r, i) => {
    const code = String(r[0] ?? "").trim();
    const apps = ["stock", "groupbuy", "orderslip"].filter((a) => ticked(r[INVITE_COL[a]]));
    if (!code || !apps.length) return;
    const max = Number(String(r[6] ?? "").trim() || NaN);
    invites.push({
      row: i + 2,
      code,
      apps,
      note: String(r[3] ?? "").trim(),
      created: String(r[4] ?? "").trim(),
      expires: sheetTime(r[5]),
      max: Number.isFinite(max) && max > 0 ? Math.floor(max) : null,
      used: Math.max(0, Math.floor(Number(r[7]) || 0)),
    });
  });
  // null = no 管理碼 row yet (added by loadAccess); "" = owner closed the page.
  const adminCode = codes.has(ADMIN_LABEL) ? codes.get(ADMIN_LABEL) : null;
  // Old ☐ cells still to turn into the 閱讀／寫入 dropdown (upgradeLevels).
  const checkboxes = [];
  rows.forEach((r, i) => {
    for (const app of Object.keys(APPS)) {
      if (isCheckbox(r[COL[app]])) checkboxes.push({ row: i + 2, col: COL[app], write: ticked(r[COL[app]]) });
    }
  });
  return { users, devices, invites, legacy, adminCode, checkboxes, npTicks, keyHeader, inviteHeader };
}

/** All four tabs in ONE values:batchGet — Google counts each request
 *  against the service account's read quota (60 / minute, shared with
 *  both apps), so one read here instead of four. */
async function readRaw(id) {
  // 鑰匙 / 邀請 are read from row 1 so the 落貨 / 免 Passkey headers
  // (added at the end, see ensureNewHeaders) can be checked as well.
  const ranges = [
    `${quoted(KEYS_TAB)}!A1:H${MAX_ROWS}`,
    `${quoted(DEVICES_TAB)}!A2:H${MAX_DEVICES}`,
    `${quoted(SETTINGS_TAB)}!A1:B30`,
    `${quoted(INVITES_TAB)}!A1:I${MAX_INVITES + 1}`,
  ];
  const q = new URLSearchParams([...ranges.map((r) => ["ranges", r]), ["valueRenderOption", "UNFORMATTED_VALUE"]]);
  const r = await sheetsApi("GET", `${encodeURIComponent(id)}/values:batchGet?${q}`);
  const [keys, devices, settings, invites] = ranges.map((_, i) => r.valueRanges?.[i]?.values ?? []);
  return parse(keys.slice(1), devices, settings, invites.slice(1), keys[0] ?? [], invites[0] ?? []);
}

/** The whole 鑰匙簿, cached for 30 s (`fresh`: 1.5 s, so a check and the
 *  write right after it share one read). Writes clear the cache. Creates
 *  missing tabs. */
export async function loadAccess({ fresh = false } = {}) {
  const id = accessSheetId();
  if (!id) return { users: [], devices: [], invites: [], legacy: [], adminCode: "", checkboxes: [] };
  if (cache && Date.now() - cache.at < (fresh ? FRESH_MS : CACHE_MS)) return cache.data;
  let data;
  try {
    data = await readRaw(id);
  } catch (e) {
    // A missing tab reads as "Unable to parse range": set the sheet up once.
    if (!(e instanceof HttpError && e.status === 400)) throw e;
    await setup(id);
    data = await readRaw(id);
  }
  if (data.checkboxes.length) await upgradeLevels(id, data.checkboxes);
  if (data.npTicks.length) await datedNoPasskey(id, data.npTicks);
  await ensureNewHeaders(id, data);
  if (data.adminCode === null) data.adminCode = await addAdminCode(id);
  cache = { at: Date.now(), data };
  return data;
}

/** One-off for 鑰匙簿 made before 落貨記錄 / 免 Passkey: the 鑰匙 G / H
 *  and 邀請 I header cells are empty, so fill just those cells (never
 *  touches any other header or row). Best effort, like upgradeLevels:
 *  until it works the apps still read and write fine — only the header
 *  label is missing. */
async function ensureNewHeaders(id, data) {
  const head = (col) => String(data.keyHeader?.[col] ?? "").trim();
  // 免 Passkey only goes into an EMPTY H1: before it existed the README
  // said extra columns could go after G, so H1 may be the owner's own.
  const keyHeads = [
    [COL.orderslip, APPS.orderslip.label],
    ...(head(COL.noPasskey) ? [] : [[COL.noPasskey, NO_PASSKEY_LABEL]]),
  ].filter(([col, label]) => head(col) !== label);
  const inviteHead = String(data.inviteHeader?.[INVITE_COL.orderslip] ?? "").trim() !== APPS.orderslip.label;
  if (!keyHeads.length && !inviteHead) return;
  try {
    const tabs = await tabIds(id);
    const requests = [];
    if (tabs[KEYS_TAB] !== undefined) {
      for (const [col, label] of keyHeads) {
        requests.push({ updateCells: { start: { sheetId: tabs[KEYS_TAB], rowIndex: 0, columnIndex: col }, rows: [{ values: [str(label)] }], fields: "userEnteredValue" } });
      }
    }
    if (inviteHead && tabs[INVITES_TAB] !== undefined) {
      requests.push({ updateCells: { start: { sheetId: tabs[INVITES_TAB], rowIndex: 0, columnIndex: INVITE_COL.orderslip }, rows: [{ values: [str(APPS.orderslip.label)] }], fields: "userEnteredValue" } });
    }
    if (requests.length) await batch(id, requests);
  } catch (e) {
    console.error("鑰匙簿: adding 落貨 / 免 Passkey header failed", e);
  }
}

/** One-off: the 倉庫 / 團購 cells of rows written before 閱讀／寫入 are
 *  ☐ checkboxes, which can't hold 閱讀. Turn each into the dropdown —
 *  ticked → 寫入 (same access as before), unticked → blank. Touches only
 *  cells still holding TRUE / FALSE, so running it twice is harmless.
 *  Best effort: access already reads a tick as 寫入, so a failure here
 *  changes nothing for anyone and is simply retried on the next read. */
async function upgradeLevels(id, cells) {
  try {
    const sheetId = (await tabIds(id))[KEYS_TAB];
    if (sheetId === undefined) return;
    await batch(id, cells.map((c) => ({
      updateCells: {
        start: { sheetId, rowIndex: c.row - 1, columnIndex: c.col },
        rows: [{ values: [level(c.write ? "write" : null)] }],
        fields: LEVEL_FIELDS,
      },
    })));
  } catch (e) {
    console.error("鑰匙簿 upgrade to 閱讀／寫入 failed", e);
  }
}

/** 鑰匙!H cells holding a ☑ (免 Passkey from before it had an end date, or
 *  ticked by hand): write the end date parse() gave them (now + 30 days),
 *  so the 30 days really start now and don't restart on every read. Best
 *  effort like upgradeLevels: until it works the tick counts from now. */
async function datedNoPasskey(id, cells) {
  try {
    const sheetId = (await tabIds(id))[KEYS_TAB];
    if (sheetId === undefined) return;
    await batch(id, cells.map((c) => ({
      updateCells: {
        start: { sheetId, rowIndex: c.row - 1, columnIndex: COL.noPasskey },
        rows: [{ values: [npCell(c.until)] }],
        fields: LEVEL_FIELDS,
      },
    })));
  } catch (e) {
    console.error("鑰匙簿: dating 免 Passkey ☑ failed", e);
  }
}

/** One-off for 鑰匙簿 from before the 管理 page: add a 管理碼 row to 設定.
 *  Best effort — until it works the 管理 page just stays closed. */
async function addAdminCode(id) {
  try {
    const sheetId = (await tabIds(id))[SETTINGS_TAB];
    if (sheetId === undefined) return "";
    const code = newAdminCode();
    await batch(id, [{ appendCells: { sheetId, rows: [{ values: [str(ADMIN_LABEL), str(code)] }], fields: "userEnteredValue" } }]);
    return code;
  } catch (e) {
    console.error("鑰匙簿: adding 管理碼 failed", e);
    return "";
  }
}

export function forgetCache() {
  cache = null;
}

/** "ok" | "expired" | "used" (used up) for an invite row. */
export function inviteState(i, now = winnipegNow()) {
  if (i.legacy) return "ok";
  if (i.expires && i.expires <= now) return "expired";
  if (i.max !== null && i.used >= i.max) return "used";
  return "ok";
}

/** The usable invite behind this code ({apps, note, …}), or null (wrong,
 *  deleted, expired or used up). Compares every code in constant time, so
 *  timing never hints at a near match. */
export async function findInvite(invite, opts) {
  if (!accessSheetId() || typeof invite !== "string" || !invite) return null;
  const data = await loadAccess(opts);
  let hit = null;
  for (const i of [...data.invites, ...data.legacy]) if (sameSecret(invite, i.code) && !hit) hit = i;
  return hit && inviteState(hit) === "ok" ? hit : null;
}

/** True if this is the 管理碼 in 設定 (a blank 管理碼 matches nothing). */
export async function isAdmin(code) {
  if (!accessSheetId() || typeof code !== "string" || code.length < 12) return false;
  const want = (await loadAccess()).adminCode;
  return !!want && sameSecret(code, want);
}

/** find() on the cached 鑰匙簿; on a miss, re-read it — the row may have
 *  been written a moment ago by another server instance (Vercel runs
 *  several, each with its own 30 s cache) — but at most once every 2 s per
 *  instance, so wrong keys / stale cookies can't flood Google. */
async function lookup(find, opts = {}) {
  const hit = find(await loadAccess(opts));
  if (hit || opts.fresh) return hit ?? null;
  if (cache && Date.now() - cache.at < MISS_REFRESH_MS) return null;
  return find(await loadAccess({ fresh: true })) ?? null;
}

/** The person this key belongs to, or null. */
export async function findUser(key, opts) {
  if (typeof key !== "string" || key.length < 20) return null;
  const h = fingerprint(key);
  return lookup((d) => d.users.find((u) => u.hash === h), opts);
}

/** This person's devices (any state). */
export async function devicesOf(user) {
  return (await loadAccess()).devices.filter((d) => d.keyHash === user.hash);
}

export const findDevice = (user, credId, opts) =>
  lookup((d) => d.devices.find((x) => x.credId === credId && x.keyHash === user.hash), opts);

/** "approved" | "pending" | "none" for the device behind this request's
 *  session cookie (one cookie per key). A 免 Passkey person (not yet
 *  expired) counts as "approved" on every device, cookie or not. */
export async function deviceState(user, cookieHeader) {
  if (user.noPasskey) return "approved";
  const credId = sessionCred(readCookie(cookieHeader, cookieName(user.hash)), user.hash);
  if (!credId) return "none";
  const dev = await findDevice(user, credId);
  return !dev ? "none" : dev.ok ? "approved" : "pending";
}

/** What this request may do in this app: "write" | "read" | null (nothing).
 *  Needs the person set to 閱讀／寫入 for the app in 鑰匙 AND this device
 *  (its passkey session) ticked in 裝置 — or, instead of the device, a 免
 *  Passkey end date in 鑰匙 H that hasn't come yet. */
export async function accessLevel(app, key, cookieHeader) {
  if (!Object.hasOwn(APPS, app)) return null;
  const u = await findUser(key);
  if (!u?.level[app]) return null;
  return (await deviceState(u, cookieHeader)) === "approved" ? u.level[app] : null;
}

// --- writing -----------------------------------------------------------------

let tabCache = null; // { at, id, ids } — tab ids hardly ever change
const TAB_CACHE_MS = 10 * 60_000;

/** Tab title → sheetId, kept 10 min (one read saved on every write).
 *  `fresh` for setup; a failed write forgets it (see batch). */
async function tabIds(id, { fresh = false } = {}) {
  if (!fresh && tabCache?.id === id && Date.now() - tabCache.at < TAB_CACHE_MS) return tabCache.ids;
  const r = await sheetsApi("GET", `${encodeURIComponent(id)}?fields=${encodeURIComponent("sheets.properties(sheetId,title)")}`);
  const ids = Object.fromEntries((r.sheets ?? []).map((s) => [s.properties.title, s.properties.sheetId]));
  tabCache = { at: Date.now(), id, ids };
  return ids;
}

/** batchUpdate on the 鑰匙簿. If Google refuses it, the cached tab ids
 *  may be stale (owner deleted / re-made a tab), so drop them. */
async function batch(id, requests) {
  try {
    return await sheetsApi("POST", `${encodeURIComponent(id)}:batchUpdate`, { requests });
  } catch (e) {
    tabCache = null;
    throw e;
  }
}

const str = (v) => ({ userEnteredValue: { stringValue: String(v) } });
/** A checkbox cell. Carries its own validation: see setup() for why the
 *  column isn't pre-filled with checkboxes. */
const checkbox = (v) => ({
  userEnteredValue: { boolValue: !!v },
  dataValidation: { condition: { type: "BOOLEAN" }, strict: true },
  userEnteredFormat: { horizontalAlignment: "CENTER" },
});
/** A 鑰匙!B / C / G cell: dropdown of 閱讀 / 寫入 (blank = no access). */
const level = (v) => ({
  userEnteredValue: { stringValue: v ? LEVELS[v] : "" },
  dataValidation: {
    condition: { type: "ONE_OF_LIST", values: [{ userEnteredValue: LEVELS.read }, { userEnteredValue: LEVELS.write }] },
    strict: true,
    showCustomUi: true,
  },
  userEnteredFormat: { horizontalAlignment: "CENTER" },
});
const LEVEL_FIELDS = "userEnteredValue,dataValidation,userEnteredFormat.horizontalAlignment";
/** A 鑰匙!H cell: the 免 Passkey end time as text ("" = passkey needed).
 *  Written with LEVEL_FIELDS, so an old ☐ checkbox there goes away. */
const npCell = (until) => ({ userEnteredValue: { stringValue: until || "" }, userEnteredFormat: { horizontalAlignment: "CENTER" } });

/** Adds 鑰匙 / 裝置 / 邀請 / 設定 if they are missing (never touches existing tabs). */
async function setup(id) {
  const have = await tabIds(id, { fresh: true });
  const used = new Set(Object.values(have));
  const newId = () => {
    let n;
    do n = randomInt(1, 2 ** 31 - 1);
    while (used.has(n));
    used.add(n);
    return n;
  };
  const requests = [];
  if (!(KEYS_TAB in have)) {
    const sheetId = newId();
    requests.push(
      { addSheet: { properties: { sheetId, title: KEYS_TAB, index: 0, gridProperties: { frozenRowCount: 1 } } } },
      { updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: HEADER.map(str) }], fields: "userEnteredValue" } },
      // No column-wide dropdowns / checkboxes: each appended row brings
      // its own (level(), checkbox()), so appendCells always lands right
      // after the last person.
    );
  }
  if (!(DEVICES_TAB in have)) {
    const sheetId = newId();
    requests.push(
      { addSheet: { properties: { sheetId, title: DEVICES_TAB, index: 1, gridProperties: { frozenRowCount: 1 } } } },
      { updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: DEVICE_HEADER.map(str) }], fields: "userEnteredValue" } },
    );
  }
  if (!(INVITES_TAB in have)) {
    const sheetId = newId();
    requests.push(
      { addSheet: { properties: { sheetId, title: INVITES_TAB, index: 2, gridProperties: { frozenRowCount: 1 } } } },
      { updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: INVITE_HEADER.map(str) }], fields: "userEnteredValue" } },
    );
  }
  if (!(SETTINGS_TAB in have)) {
    const sheetId = newId();
    requests.push(
      { addSheet: { properties: { sheetId, title: SETTINGS_TAB } } },
      {
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: [
            { values: [str(ADMIN_LABEL), str(newAdminCode())] },
            { values: [] },
            {
              values: [
                str("說明"),
                str("管理頁：https://<你個域名>/?admin=<上面個管理碼>，喺度揀 app 整邀請連結、停用舊連結。清空管理碼 = 關閉管理頁；改 = 舊管理頁連結即刻失效。"),
              ],
            },
          ],
          fields: "userEnteredValue",
        },
      },
    );
  }
  if (requests.length) {
    await batch(id, requests);
    tabCache = null; // new tabs → new ids
  }
}

const randomCode = (n) => {
  const abc = "23456789abcdefghjkmnpqrstuvwxyz"; // no 0/o/1/l/i
  return Array.from({ length: n }, () => abc[randomInt(abc.length)]).join("");
};
export const newInviteCode = () => randomCode(16);
export const newAdminCode = () => randomCode(24);

// Written to 鑰匙 D 申請 and read back by label (倉庫 / 團購 / 落貨): keep as is.
const appsText = (flags) => Object.keys(APPS).filter((a) => flags[a]).map((a) => APPS[a].label).join("、");
/** For the owner's emails: apps as people see them, 落貨 inside 倉庫 —
 *  e.g. 倉庫（存貨／出入記錄、落貨）、團購. */
const appsEmailText = (flags) =>
  PAGE_IDS.filter((page) => appsOnPage(page).some((a) => flags[a]))
    .map((page) => {
      const apps = appsOnPage(page);
      return apps.length > 1 ? `${APPS[page].label}（${apps.filter((a) => flags[a]).map((a) => APPS[a].part).join("、")}）` : APPS[page].label;
    })
    .join("、");
/** Where to pick 閱讀／寫入 on the admin page, e.g. 「倉庫」入面「存貨／出入記錄」同「落貨」、「團購」. */
const PICK_WHERE = PAGE_IDS.map((page) => {
  const apps = appsOnPage(page);
  return apps.length > 1 ? `「${APPS[page].label}」入面${apps.map((a) => `「${APPS[a].part}」`).join("同")}` : `「${APPS[page].label}」`;
}).join("、");

/** Invite link → new pending person, asking for the apps that invite
 *  covers. Returns their key (shown once). */
export async function register(invite, rawName) {
  const id = accessSheetId();
  if (!id) throw new HttpError(404, "not_found", "not found");
  const data = await loadAccess({ fresh: true });
  const inv = await findInvite(invite);
  if (!inv) throw new HttpError(404, "not_found", "not found");
  const apps = inv.apps;
  const name = String(rawName ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 30);
  if (!name) throw new HttpError(400, "bad_input", "請填你個名。");
  const want = Object.fromEntries(Object.keys(APPS).map((a) => [a, apps.includes(a)]));
  const pending = data.users.filter((u) => !u.ok.stock && !u.ok.groupbuy && !u.ok.orderslip).length;
  if (pending >= MAX_PENDING) throw new HttpError(429, "too_many", "而家等緊批准嘅申請太多，請直接搵管理員。");
  if (data.users.length + 1 >= MAX_ROWS) throw new HttpError(429, "too_many", "鑰匙簿滿咗，請搵管理員。");

  const key = randomBytes(24).toString("base64url"); // 192-bit
  const tabs = await tabIds(id);
  const requests = [
    {
      appendCells: {
        sheetId: tabs[KEYS_TAB],
        // 7th value is the 落貨 column (G): blank = no access yet; 8th is
        // 免 Passkey (H): blank = passkey needed, as for everyone.
        rows: [{ values: [str(name), level(null), level(null), str(appsText(want)), str(winnipegNow()), str(fingerprint(key)), level(null), npCell("")] }],
        fields: "userEnteredValue,dataValidation,userEnteredFormat.horizontalAlignment",
      },
    },
  ];
  // Count the use in the same batchUpdate (row found by its code just now).
  // Two people opening a 1-use link at the very same moment could both get
  // in; each still needs the owner's approval.
  if (!inv.legacy && tabs[INVITES_TAB] !== undefined) {
    requests.push({
      updateCells: {
        start: { sheetId: tabs[INVITES_TAB], rowIndex: inv.row - 1, columnIndex: 7 },
        rows: [{ values: [{ userEnteredValue: { numberValue: inv.used + 1 } }] }],
        fields: "userEnteredValue",
      },
    });
  }
  await batch(id, requests);
  forgetCache();
  // Email now, and again once they register a device (see addDevice).
  await notifyOwner(`${clean(name)} 新申請：${appsEmailText(want)}`, [
    `${clean(name)} 用邀請連結申請咗 key：${appsEmailText(want)}`,
    ...(inv.note ? [`邀請連結備註：${clean(inv.note)}`] : []),
    `時間（Winnipeg）：${winnipegNow()}`,
    "",
    `佢仲未登記裝置；佢喺部機撳「登記呢部裝置」之後你會再收到一封 email。`,
    `批准：開管理頁「批准」tab，佢嗰格${PICK_WHERE}揀「${LEVELS.read}」（只可以睇）或者「${LEVELS.write}」（可以改），裝置登記咗之後再撳「批准」。`,
    `（或者喺鑰匙簿：「鑰匙」tab 佢嗰行揀「${LEVELS.read}」／「${LEVELS.write}」，「裝置」tab 剔「批准」。）`,
    `如果你唔認識呢個人（例如條連結畀咗人），可以刪咗「鑰匙」嗰行。`,
  ]);
  return { key, name };
}

// --- 管理 page: invite links ---------------------------------------------------

/** Every invite row, newest first, for the 管理 page. */
export async function listInvites() {
  // Cached like everything else: writes from this page clear the cache, so
  // its own changes show at once; edits made in the Sheet within 30 s.
  const data = await loadAccess();
  const now = winnipegNow();
  return {
    invites: data.invites
      .map((i) => ({ code: i.code, apps: i.apps, note: i.note, created: i.created, expires: i.expires, max: i.max, used: i.used, state: inviteState(i, now) }))
      .reverse(),
    legacy: data.legacy.map((i) => ({ label: i.label, apps: i.apps })),
  };
}

/** New invite link row. apps ⊆ stock/groupbuy/orderslip (≥ 1); days / uses: a
 *  positive whole number, or null for no limit. */
export async function createInvite({ apps, note, days, uses }) {
  const id = accessSheetId();
  const want = Object.keys(APPS).filter((a) => Array.isArray(apps) && apps.includes(a));
  if (!want.length) throw new HttpError(400, "bad_input", "最少揀一個 app。");
  const whole = (v, max) => (v === null || v === undefined || v === "" ? null : Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= max ? Number(v) : NaN);
  const d = whole(days, 3650);
  const u = whole(uses, 1000);
  if (Number.isNaN(d) || Number.isNaN(u)) throw new HttpError(400, "bad_input", "有效期／次數唔啱。");
  const text = String(note ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 40);
  const data = await loadAccess({ fresh: true });
  if (data.invites.length >= MAX_INVITES) throw new HttpError(429, "too_many", "邀請連結太多，請先停用啲舊嘅。");
  const code = newInviteCode();
  const flags = Object.fromEntries(Object.keys(APPS).map((a) => [a, want.includes(a)]));
  const created = winnipegNow();
  const expires = d ? winnipegAt(Date.now() + d * 86400_000) : "";
  const num = (v) => (v === null ? { userEnteredValue: { stringValue: "" } } : { userEnteredValue: { numberValue: v } });
  const sheetId = (await tabIds(id))[INVITES_TAB];
  await batch(id, [
    {
      appendCells: {
        sheetId,
        // 9th value is the 落貨 checkbox (I): the first eight columns
        // keep their old order, so old rows still read right.
        rows: [{ values: [str(code), checkbox(flags.stock), checkbox(flags.groupbuy), str(text), str(created), str(expires), num(u), num(0), checkbox(flags.orderslip)] }],
        fields: "userEnteredValue,dataValidation,userEnteredFormat.horizontalAlignment",
      },
    },
  ]);
  forgetCache();
  return { code, apps: want, note: text, created, expires, max: u, used: 0, state: "ok" };
}

/** Deletes the invite row with this code (found by code, not row number). */
export async function revokeInvite(code) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const inv = typeof code === "string" && code ? data.invites.find((i) => i.code === code) : null;
  if (!inv) throw new HttpError(404, "not_found", "搵唔到呢條連結，可能已經停用咗。");
  const sheetId = (await tabIds(id))[INVITES_TAB];
  await batch(id, [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: inv.row - 1, endIndex: inv.row } } }]);
  forgetCache();
}

/** Deletes every 邀請 row that no longer works (過咗期 / 用完). Returns
 *  how many went. Bottom row first, so the row numbers stay right. */
export async function clearDeadInvites() {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const now = winnipegNow();
  const dead = data.invites.filter((i) => inviteState(i, now) !== "ok").map((i) => i.row).sort((a, b) => b - a);
  if (!dead.length) return 0;
  const sheetId = (await tabIds(id))[INVITES_TAB];
  await batch(id, dead.map((row) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row } } })));
  forgetCache();
  return dead.length;
}

/** Removes an old fixed invite code (倉庫邀請碼 …): deletes its 設定 row,
 *  found by its label. Only those three labels can be removed this way. */
export async function removeLegacyInvite(label) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const inv = data.legacy.find((i) => i.label === label);
  if (!inv?.row) throw new HttpError(404, "not_found", "搵唔到呢個舊邀請碼，可能已經移除咗。");
  const sheetId = (await tabIds(id))[SETTINGS_TAB];
  await batch(id, [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: inv.row - 1, endIndex: inv.row } } }]);
  forgetCache();
}

// --- 管理 page: people and devices ------------------------------------------------
// The same changes the owner can make by hand in 鑰匙 / 裝置, from the 管理
// page. Rows are always found again by key fingerprint / passkey id in a
// fresh read, never by a row number the page remembered.

/** Everyone in 鑰匙 with their devices, newest first. `pending`: asked for
 *  an app that isn't set yet, or has a device still waiting. */
export function peopleOf(data) {
  return data.users
    .map((u) => {
      const devices = data.devices
        .filter((d) => d.keyHash === u.hash)
        .map((d) => ({ id: d.credId, label: d.label, at: d.at, ok: d.ok }))
        .reverse();
      const waitingApps = Object.keys(APPS).filter((a) => u.requested[a] && !u.level[a]);
      return {
        id: u.hash,
        name: u.name,
        asked: u.asked,
        requested: u.requested,
        level: u.level,
        noPasskey: u.noPasskey,
        // The end time even once it's past, so the page can say it expired.
        noPasskeyUntil: u.noPasskeyUntil,
        devices,
        // A 免 Passkey person's devices don't matter, so one left
        // unapproved doesn't keep them on the waiting list.
        pending: waitingApps.length > 0 || (!u.noPasskey && devices.some((d) => !d.ok)),
      };
    })
    .reverse();
}

export async function listPeople({ fresh = false } = {}) {
  return { people: peopleOf(await loadAccess({ fresh })) };
}

const personOf = (data, id) => (typeof id === "string" && /^[0-9a-f]{64}$/.test(id) ? data.users.find((u) => u.hash === id) : null);
const deviceOf = (data, id) => (typeof id === "string" && id ? data.devices.find((d) => d.credId === id) : null);
const goneUser = () => new HttpError(404, "gone", "搵唔到呢個人，可能已經喺鑰匙簿刪咗。");
const goneDevice = () => new HttpError(404, "gone", "搵唔到呢部裝置，可能已經喺鑰匙簿刪咗。");

/** 鑰匙!B / C / G for one person: "read" | "write" | null (no access). */
export async function setLevel(userId, app, want) {
  if (!Object.hasOwn(APPS, app) || !(want === null || want === "read" || want === "write")) {
    throw new HttpError(400, "bad_input", "揀唔啱。");
  }
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const u = personOf(data, userId);
  if (!u) throw goneUser();
  const sheetId = (await tabIds(id))[KEYS_TAB];
  await batch(id, [
    { updateCells: { start: { sheetId, rowIndex: u.row - 1, columnIndex: COL[app] }, rows: [{ values: [level(want)] }], fields: LEVEL_FIELDS } },
  ]);
  forgetCache();
}

/** 鑰匙!H (免 Passkey 到期) for one person: `days` (7 / 30 / 90) = their key
 *  alone opens the apps they're set to, on any device, for that many days
 *  from now (again from now if it was already on); 0 / null = off now. */
export async function setNoPasskey(userId, days) {
  if (!(days === null || days === 0 || NO_PASSKEY_DAYS.includes(days))) throw new HttpError(400, "bad_input", "揀唔啱。");
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const u = personOf(data, userId);
  if (!u) throw goneUser();
  const sheetId = (await tabIds(id))[KEYS_TAB];
  await batch(id, [
    {
      updateCells: {
        start: { sheetId, rowIndex: u.row - 1, columnIndex: COL.noPasskey },
        rows: [{ values: [npCell(days ? winnipegAt(Date.now() + days * 86400_000) : "")] }],
        fields: LEVEL_FIELDS,
      },
    },
  ]);
  forgetCache();
}

/** 裝置!B (批准 ☐) for one passkey. */
export async function setDevice(credId, ok) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const d = deviceOf(data, credId);
  if (!d) throw goneDevice();
  const sheetId = (await tabIds(id))[DEVICES_TAB];
  await batch(id, [
    {
      updateCells: {
        start: { sheetId, rowIndex: d.row - 1, columnIndex: 1 },
        rows: [{ values: [checkbox(ok === true)] }],
        fields: "userEnteredValue,dataValidation,userEnteredFormat.horizontalAlignment",
      },
    },
  ]);
  forgetCache();
}

const deleteRows = (sheetId, rows) =>
  [...rows].sort((a, b) => b - a).map((row) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row } } }));

/** Deletes one 裝置 row (that passkey has to register again). */
export async function removeDevice(credId) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const d = deviceOf(data, credId);
  if (!d) throw goneDevice();
  await batch(id, deleteRows((await tabIds(id))[DEVICES_TAB], [d.row]));
  forgetCache();
}

/** Deletes a person's 鑰匙 row (their key stops working at once) and all
 *  their 裝置 rows, in one batchUpdate. Bottom row first in each tab. */
export async function removePerson(userId) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const u = personOf(data, userId);
  if (!u) throw goneUser();
  const tabs = await tabIds(id);
  const devRows = data.devices.filter((d) => d.keyHash === u.hash).map((d) => d.row);
  await batch(id, [...deleteRows(tabs[KEYS_TAB], [u.row]), ...(devRows.length ? deleteRows(tabs[DEVICES_TAB], devRows) : [])]);
  forgetCache();
}

/** User agent → "iPhone · Safari" (informational only). */
export function deviceLabel(ua, standalone) {
  ua = String(ua ?? "");
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Macintosh/.test(ua) ? (/Mobile/.test(ua) ? "iPad" : "Mac") : /Windows/.test(ua) ? "Windows"
    : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "裝置";
  const br = standalone ? "主畫面 app" : /Edg/.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung"
    : /CriOS|Chrome/.test(ua) ? "Chrome" : /FxiOS|Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "瀏覽器";
  return `${os} · ${br}`;
}

/** A verified new passkey → pending row in 裝置 (idempotent per passkey),
 *  and an email to the owner. */
export async function addDevice(user, reg, label) {
  const id = accessSheetId();
  const data = await loadAccess({ fresh: true });
  const mine = data.devices.filter((d) => d.keyHash === user.hash);
  const same = mine.find((d) => d.credId === reg.credId);
  if (same) return same;
  if (mine.filter((d) => !d.ok).length >= MAX_PENDING_DEVICES_EACH) {
    throw new HttpError(429, "too_many", "已經有幾部裝置等緊批准，請直接搵管理員。");
  }
  if (data.devices.filter((d) => !d.ok).length >= MAX_PENDING_DEVICES || data.devices.length + 1 >= MAX_DEVICES) {
    throw new HttpError(429, "too_many", "而家等緊批准嘅裝置太多，請直接搵管理員。");
  }
  const sheetId = (await tabIds(id))[DEVICES_TAB];
  await batch(id, [
    {
      appendCells: {
        sheetId,
        rows: [
          {
            values: [str(user.name), checkbox(false), str(label), str(winnipegNow()), str(user.hash), str(reg.credId), str(reg.alg), str(reg.spki)],
          },
        ],
        fields: "userEnteredValue,dataValidation,userEnteredFormat.horizontalAlignment",
      },
    },
  ]);
  forgetCache();
  const isNew = mine.length === 0 && !user.ok.stock && !user.ok.groupbuy && !user.ok.orderslip;
  const wants = appsEmailText(user.requested) || "（未有）";
  await notifyOwner(
    `${clean(user.name)} 新裝置：${clean(label)}`,
    [
      `${clean(user.name)} 登記咗一部裝置：${clean(label)}`,
      `申請用：${wants}`,
      `時間（Winnipeg）：${winnipegNow()}`,
      "",
      isNew
        ? `批准：開管理頁「批准」tab，${PICK_WHERE}揀「${LEVELS.read}」或者「${LEVELS.write}」，再撳呢部裝置嘅「批准」。（或者喺鑰匙簿「鑰匙」tab 揀，「裝置」tab 剔「批准」。）`
        : `批准呢部裝置：開管理頁「批准」tab 撳「批准」，或者喺鑰匙簿「裝置」tab 剔「批准」。`,
      `如果唔係佢本人（例如條連結畀咗人），唔好批准，喺管理頁撳「刪除」（或者刪咗「裝置」嗰行）。`,
    ],
  );
  return { ...reg, ok: false, keyHash: user.hash };
}

// --- email to the owner (Resend) -----------------------------------------------

const clean = (s) => String(s).replace(/[\r\n]+/g, " ").slice(0, 60);

/** Emails NOTIFY_EMAIL through Resend (RESEND_API_KEY). Never throws: a
 *  failed email must not lose the request, which is already in the sheet. */
export async function notifyOwner(subject, lines) {
  const to = process.env.NOTIFY_EMAIL;
  const apiKey = process.env.RESEND_API_KEY;
  if (!to || !apiKey) return false;
  const sheetUrl = `https://docs.google.com/spreadsheets/d/${accessSheetId()}/edit`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM || "鑰匙簿 <onboarding@resend.dev>",
        to: [to],
        subject: `【鑰匙簿】${clean(subject)}`,
        text: `${lines.join("\n")}\n\n${sheetUrl}\n`,
      }),
    });
    if (!res.ok) console.error("notify email failed", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (e) {
    console.error("notify email failed", e);
    return false;
  }
}
