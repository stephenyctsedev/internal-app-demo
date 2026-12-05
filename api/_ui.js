// Small server-rendered pages for the key flow: the invite (申請) form, a
// person's own key page (我的鑰匙) and the owner's 管理 page (approvals +
// invite links).
// Plain HTML + a few lines of JS, no build.
import { APPS, PAGE_IDS, appsOnPage } from "./_lib.js";
import { NO_PASSKEY_DAYS } from "./_access.js";
import { LANG_STYLE, langScript, langToggle } from "./_i18n.js";
import { splashLinks } from "./_splash.js";

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const STYLE = `
:root{color-scheme:light dark;--bg:#f6f6f3;--card:#fff;--ink:#1d1d1b;--mute:#6b6b66;--line:#e2e2dc;
--stock:#ea580c;--groupbuy:#177245;--orderslip:#2563eb;--ok:#177245;--ok-bg:#e7f4ec;--wait:#9a6700;--wait-bg:#fdf3d8;--err:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1e1e1c;--ink:#ecece8;--mute:#a2a29c;--line:#34342f;
--ok:#5fc48a;--ok-bg:#16301f;--wait:#e3b341;--wait-bg:#33290f;--err:#f97066}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font:16px/1.5 -apple-system,BlinkMacSystemFont,"PingFang HK","Noto Sans HK","Microsoft JhengHei",sans-serif;padding:24px 16px 40px}
main{max-width:440px;margin:0 auto}
h1{font-size:22px;margin:0 0 4px}p{margin:0 0 12px}.mute{color:var(--mute);font-size:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:12px 0;display:flex;gap:12px;align-items:center}
.card img{width:44px;height:44px;border-radius:10px;flex:none}.card .t{flex:1;min-width:0}.card b{display:block}
.pill{display:inline-block;font-size:13px;padding:2px 8px;border-radius:99px}
.pill.ok{color:var(--ok);background:var(--ok-bg)}.pill.wait{color:var(--wait);background:var(--wait-bg)}.pill.no{color:var(--mute);border:1px solid var(--line)}
.pill.warn{color:var(--err);border:1px solid var(--err);font-weight:600}
.part{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:4px}.part>span:first-child{font-size:13px;color:var(--mute);min-width:5.5em}
a.btn,button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:10px 16px;cursor:pointer;text-decoration:none;color:var(--bg);background:var(--ink);white-space:nowrap}
a.btn.stock{color:#fff;background:var(--stock)}a.btn.groupbuy{color:#fff;background:var(--groupbuy)}a.btn.orderslip{color:#fff;background:var(--orderslip)}
button.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:default}
label{display:block}input[type=text]{width:100%;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);margin:6px 0 14px}
.apps{margin:0 0 8px;padding:0;list-style:none}.apps li{display:flex;gap:10px;align-items:center;padding:4px 0;font-weight:600}
.note{border-top:1px solid var(--line);margin-top:20px;padding-top:14px}
.err{color:var(--err);min-height:1.5em;margin:8px 0}
.box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0}
.box b{display:block;margin-bottom:4px}.box p{margin:4px 0 12px}.box .alt{margin:14px 0 0}
.box .alt button{margin-left:6px;padding:6px 12px}.card.dev{border-color:var(--wait);background:var(--wait-bg)}
.card.dev .mute{display:block}
h2{font-size:17px;margin:26px 0 4px}
select{font:inherit;padding:9px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);width:100%;margin:6px 0 14px}
.chk{display:flex;gap:10px;align-items:center;padding:6px 0;font-weight:600;cursor:pointer}
.chk input{width:20px;height:20px;margin:0;accent-color:var(--ink)}.chk img{width:28px;height:28px;border-radius:7px}
.gh{display:flex;gap:10px;align-items:center;padding:6px 0 2px 30px;font-weight:600}.gh img{width:28px;height:28px;border-radius:7px}
.chk.sub{padding:4px 0 4px 68px;font-weight:500;position:relative}.chk.sub input{position:absolute;left:34px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}.two label{min-width:0}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.acts .btn,.acts button{padding:8px 14px}
a.btn.wa{color:#fff;background:#1f8f4e}
input.link{font-size:14px;margin:6px 0 0}
.inv{display:block}.inv .head{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.inv .head img{width:24px;height:24px;border-radius:6px}
.inv .head b{display:inline;margin:0;flex:1;min-width:0}.inv .meta{font-size:13px;color:var(--mute);margin:6px 0 0}
.inv.off{opacity:.65}.inv .acts button{padding:6px 12px;font-size:14px}
#f .err{min-height:0;margin:0 0 10px}#f .err:empty,#listErr:empty{display:none}
#cleanup{margin:4px 0 0;font-size:14px;padding:8px 14px}
button.danger{background:transparent;color:var(--err);border:1px solid var(--line)}
.inapp{position:relative;border-color:var(--wait);background:var(--wait-bg);padding-right:44px}
.inapp .arrow{position:absolute;top:8px;right:14px;font-size:26px;line-height:1;color:var(--wait)}
.inapp ol{margin:0 0 4px;padding-left:22px;font-weight:600}.inapp ol li{margin:2px 0}
.tabs{display:flex;gap:4px;background:var(--line);padding:3px;border-radius:12px;margin:4px 0 16px}
.tabs button{flex:1;background:transparent;color:var(--mute);padding:8px 10px;border-radius:9px}
.tabs button[aria-selected=true]{background:var(--card);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.15)}
.count{display:inline-block;min-width:20px;padding:0 6px;margin-left:6px;border-radius:99px;background:var(--wait);color:var(--card);font-size:12px;line-height:20px}
.count[hidden]{display:none}
.person{display:block;padding:10px 12px;margin:8px 0}.person.wait{border-color:var(--wait)}
.person .head{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.person .head b{display:inline;margin:0;overflow-wrap:anywhere}
.person .head .when{font-size:13px;color:var(--mute);flex:1;min-width:0}
button.link{background:none;border:0;padding:2px 0;font-size:13px;font-weight:600;color:var(--err)}
.person .app,.person .dv{display:flex;gap:8px;align-items:center;padding:5px 0}
.person .app img{width:22px;height:22px;border-radius:6px;flex:none}
.person .app .n{flex:1;min-width:0;font-weight:600;font-size:15px}
.person .app.grp{padding-bottom:0}.person .app.sub{padding-left:30px}.person .app.sub .n{font-weight:500;font-size:14px}
.tag{color:var(--wait);font-size:11px;margin-left:4px;vertical-align:2px}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:9px;overflow:hidden;flex:none}
.seg button{background:transparent;color:var(--ink);border-radius:0;padding:5px 10px;font-size:13px}
.seg button+button{border-left:1px solid var(--line)}.seg button.on{background:var(--ink);color:var(--bg)}
.person .dv{border-top:1px dashed var(--line);margin-top:4px;padding-top:8px;flex-wrap:wrap}
.person .dv+.dv{margin-top:0}
.person .dv .t{flex:1;min-width:120px;font-size:14px;font-weight:600}.person .dv .t span{font-weight:400;color:var(--mute);font-size:13px;margin-left:6px}
.person .dv button{padding:5px 11px;font-size:13px}
.person .nodev{border-top:1px dashed var(--line);margin:4px 0 0;padding-top:6px;font-size:13px}
.person .np{display:flex;gap:8px;align-items:center;padding:7px 0 5px;border-top:1px dashed var(--line);margin-top:4px;flex-wrap:wrap}
.person .np .n{flex:1;min-width:140px;font-weight:600;font-size:15px}.person .np .n span{display:block;font-weight:400;font-size:12px;color:var(--mute)}
.person .np.on .n span{color:var(--err);font-weight:600}.person .np.old .n span{color:var(--wait)}
.pill.old{color:var(--mute);border:1px dashed var(--line)}
.plist summary .pill{flex:none;font-size:12px;padding:0 7px}
#npBox{border:1px solid var(--err);border-radius:12px;padding:8px 12px;font-size:14px}#npBox b{color:var(--err)}
.person .err:empty{display:none}.person .err{margin:6px 0 0;font-size:14px}
.plist{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.plist .person{border:0;border-radius:0;margin:0}.plist .person+.person{border-top:1px solid var(--line)}
.plist summary{cursor:pointer;list-style:none;display:flex;gap:8px;align-items:baseline}.plist summary::-webkit-details-marker{display:none}
.plist summary b{overflow-wrap:anywhere}.plist summary .sum{flex:1;min-width:0;text-align:right;font-size:13px;color:var(--mute)}
.plist summary::after{content:"▾";color:var(--mute);font-size:13px}.plist details[open] summary::after{content:"▴"}
.plist details[open] summary{margin-bottom:4px}.plist>p{margin:0;padding:12px}.plist details[open]{background:var(--bg)}
input.q{margin:6px 0 4px}#peopleErr:empty{display:none}
${LANG_STYLE}`;

const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

/** Chat apps' built-in browsers (WeChat above all) can't do passkeys, so
 *  Face ID never comes up there. From the request's User-Agent:
 *  null, or { app: "wechat" | "other", os: "ios" | "android" | "desktop" }. */
export function inAppOf(req) {
  const ua = String(req?.headers?.["user-agent"] ?? "");
  let app = null;
  if (/MicroMessenger|wxwork/i.test(ua)) app = "wechat";
  else if (/FBAN|FBAV|FB_IAB|Instagram|\bLine\/|DingTalk|\bQQ\/|Weibo|Lark|Feishu/i.test(ua)) app = "other";
  if (!app) return null;
  const os = /iPhone|iPad|iPod/i.test(ua) ? "ios" : /Android/i.test(ua) ? "android" : "desktop";
  return { app, os };
}

/** In place of the Face ID buttons inside an in-app browser: how to get
 *  this same page into Safari / Chrome, plus a copy-link fallback. */
function inAppBox(inApp, L) {
  const where = inApp.app === "wechat" ? L("微信", "WeChat") : L("呢個 app", "this app");
  const item =
    inApp.os === "ios"
      ? L("「在 Safari 中打開」", "\"Open in Safari\"")
      : inApp.os === "android"
        ? L("「在瀏覽器打開」", "\"Open in Browser\"")
        : L("「用預設瀏覽器打開」", "\"Open in default browser\"");
  const browser = inApp.os === "ios" ? "Safari" : "Chrome";
  return `<div class="box inapp"><span class="arrow" aria-hidden="true">↗</span>
<b>${L(`喺${where}入面用唔到 Face ID／指紋`, `Face ID / fingerprint doesn't work inside ${where}`)}</b>
<p class="mute">${L(`請用 ${browser} 開呢頁：`, `Please open this page in ${browser}:`)}</p>
<ol><li>${L("撳右上角「⋯」", "Tap \"⋯\" at the top right")}</li><li>${L(`揀${item}`, `Choose ${item}`)}</li></ol>
<p class="mute alt">${L(`搵唔到？複製連結，貼去 ${browser} 開。`, `Can't find it? Copy the link and paste it into ${browser}.`)}<button type="button" id="copyLink" class="ghost">${L("複製連結", "Copy link")}</button></p></div>`;
}

/** Wires #copyLink (if the in-app box is on the page). */
function inAppScript(L) {
  return `{const b=document.getElementById("copyLink");if(b)b.addEventListener("click",async()=>{const u=location.href;
try{await navigator.clipboard.writeText(u)}catch{const t=document.createElement("textarea");t.value=u;t.setAttribute("readonly","");document.body.append(t);t.select();t.setSelectionRange(0,u.length);try{document.execCommand("copy")}catch{}t.remove()}
b.textContent=${json(L("複製咗 ✓", "Copied ✓"))};setTimeout(()=>b.textContent=${json(L("複製連結", "Copy link"))},2000)})}`;
}

/** Tab icon + "Add to Home Screen" icon for a page. No start_url in the
 *  manifest, so a home-screen shortcut keeps the page's own URL (its ?key=
 *  or ?admin=). */
function iconHead(icon, homeTitle) {
  return `<link rel="icon" type="image/svg+xml" href="/icons/${icon}.svg" />
<link rel="icon" type="image/png" sizes="192x192" href="/icons/${icon}-192.png" />
<link rel="apple-touch-icon" href="/icons/${icon}-180.png" />
<link rel="manifest" href="/icons/${icon}.webmanifest" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="${esc(homeTitle)}" />
${splashLinks(icon)}`;
}

function shell(lang, title, body, script = "", head = "") {
  return `<!DOCTYPE html><html lang="${lang === "en" ? "en" : "zh-HK"}"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" /><meta name="referrer" content="no-referrer" />
<title>${esc(title)}</title>${head}<style>${STYLE}</style></head>
<body><main><div class="top">${langToggle(lang)}</div>${body}</main><script>${langScript(lang)}${script}</script></body></html>`;
}

/** /?invite=… — ask for a name; the apps are fixed by the invite code
 *  (the owner decides), so they are only shown, not chosen. */
export function invitePage(apps, lang = "zh", inApp = null) {
  const L = (zh, en) => (lang === "en" ? en : zh);
  // One line per app people see (page); a page holding more than one
  // permission lists the parts this link covers (倉庫存貨: 存貨／出入記錄 · 落貨).
  const list = PAGE_IDS.filter((page) => apps.some((id) => APPS[id].page === page))
    .map((page) => {
      const parts = appsOnPage(page).length > 1 ? appsOnPage(page).filter((id) => apps.includes(id)).map((id) => L(APPS[id].part, APPS[id].partEn)) : [];
      const sub = parts.length ? ` <span class="mute">${esc(parts.join(L("、", ", ")))}</span>` : "";
      return `<li><img src="/icons/${page}.svg" alt="" width="24" height="24" />${esc(L(APPS[page].title, APPS[page].titleEn))}${sub}</li>`;
    })
    .join("");
  const body = `<h1>${L("申請鑰匙", "Request a key")}</h1>
<p class="mute">${L("填好之後，管理員批准咗你先用得。", "Fill this in; you can use it once the admin approves.")}</p>
${inApp ? inAppBox(inApp, L) : ""}<form id="f" novalidate${inApp ? " hidden" : ""}>
<label>${L("你個名", "Your name")}<input type="text" name="name" maxlength="30" autocomplete="name" required /></label>
<p class="mute" style="margin:0 0 4px">${L("批准之後可以用：", "Once approved you can use:")}</p><ul class="apps">${list}</ul>
<p class="err" id="err" role="alert"></p>
<button type="submit">${L("遞交申請", "Submit request")}</button></form>
<div id="done" hidden><p><span class="pill wait">${L("等緊批准", "Waiting for approval")}</span></p><p>${L("已經遞交申請，等管理員批准。", "Request sent — waiting for the admin to approve.")}</p><p class="mute">${L("轉緊去你嘅鑰匙頁…", "Taking you to your key page…")}</p></div>`;
  // In WeChat the form stays hidden: applying there would use up a
  // one-time link, then the same link in Safari would be dead.
  const script = `${inAppScript(L)}
const f=document.getElementById("f"),err=document.getElementById("err"),done=document.getElementById("done");
f.addEventListener("submit",async(e)=>{e.preventDefault();err.textContent="";
const name=f.elements.namedItem("name").value.trim();
if(!name){err.textContent=${json(L("請填你個名。", "Please enter your name."))};return}
const b=f.querySelector("button");b.disabled=true;
try{const invite=new URLSearchParams(location.search).get("invite")||"";
const r=await fetch("/api/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"register",invite,name})});
const j=await r.json().catch(()=>({}));
if(r.ok&&j.key){f.hidden=true;done.hidden=false;
// Wait until the server can see the new key (it may answer from another
// instance), so the redirect lands on the key page, not the dead page.
for(let i=0;i<8;i++){try{const s=await fetch("/api/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"status",key:j.key})});if(s.ok)break}catch{}await new Promise(z=>setTimeout(z,1500))}
location.replace("/?key="+encodeURIComponent(j.key));return}
err.textContent=r.status===404?${json(L("呢條邀請連結已經用唔到，請搵管理員。", "This invite link no longer works — please contact the admin."))}:(j.error&&j.error.message)||${json(L("申請唔到，請再試一次。", "Couldn't send the request — please try again."))};
}catch{err.textContent=${json(L("連唔到伺服器，請檢查網絡再試。", "Can't reach the server — check your connection and try again."))}}b.disabled=false});`;
  return shell(lang, L("申請鑰匙", "Request a key"), body, script);
}

/** /?key=… (or an app this key can't open here yet) — the person's own
 *  page. `device` is this browser's state: "approved" | "pending" | "none".
 *  With "none" it registers or unlocks this device with a passkey. */
export function keyPage(user, key, device, passkey, lang = "zh", inApp = null) {
  const L = (zh, en) => (lang === "en" ? en : zh);
  const k = encodeURIComponent(key);
  const shown = Object.keys(APPS).filter((id) => user.ok[id] || user.requested[id]);
  const pill = (id) =>
    user.ok[id]
      ? `<span class="pill ok">${L("已批准", "Approved")}</span> <span class="pill no">${
          user.level[id] === "write" ? L("可以改", "Can edit") : L("只可閱讀", "View only")
        }</span>`
      : `<span class="pill wait">${L("等緊批准", "Waiting for approval")}</span>`;
  // One card per page (app icon on the home screen). The 倉庫 page holds
  // 倉庫 and 落貨, each approved on its own, so that card lists both.
  const cards = [...new Set(shown.map((id) => APPS[id].page))]
    .map((page) => {
      const apps = appsOnPage(page).filter((id) => shown.includes(id));
      const openApp = device === "approved" ? apps.find((id) => user.ok[id]) : undefined;
      const right = openApp ? `<a class="btn ${page}" href="/?app=${openApp}&amp;key=${esc(k)}">${L("開啟", "Open")}</a>` : "";
      const status =
        appsOnPage(page).length > 1
          ? apps.map((id) => `<span class="part"><span>${esc(L(APPS[id].part, APPS[id].partEn))}</span>${pill(id)}</span>`).join("")
          : pill(apps[0]);
      return `<div class="card"><img src="/icons/${page}.svg" alt="" /><div class="t"><b>${esc(L(APPS[page].title, APPS[page].titleEn))}</b>${status}</div>${right}</div>`;
    })
    .join("");
  const hasDevices = passkey.creds.length > 0;
  let dev = "";
  if (device === "pending") {
    dev = `<div class="card dev"><div class="t"><b>${L("呢部裝置等緊批准", "This device is waiting for approval")}</b><span class="mute">${L("管理員批准咗就用得，呢頁會自動更新，唔使閂。", "It works once the admin approves. This page updates by itself — no need to close it.")}</span></div></div>`;
  } else if (device === "none" && inApp) {
    dev = inAppBox(inApp, L);
  } else if (device === "none") {
    dev = hasDevices
      ? `<div class="dev box"><b>${L("確認呢部裝置", "Confirm this device")}</b><p class="mute">${L("用 Face ID／指紋／螢幕鎖，證明呢部係你登記咗嘅裝置。", "Use Face ID / fingerprint / screen lock to prove this is a device you registered.")}</p>
<button id="unlock">${L("用 Face ID／指紋解鎖", "Unlock with Face ID / fingerprint")}</button>
<p class="mute alt">${L("呢部裝置第一次用？", "First time on this device?")}<button id="enroll" class="ghost">${L("登記呢部裝置", "Register this device")}</button></p></div>`
      : `<div class="dev box"><b>${L("登記呢部裝置", "Register this device")}</b><p class="mute">${L("第一次用要用 Face ID／指紋／螢幕鎖登記呢部裝置。管理員批准咗呢部裝置，先開到 app。", "The first time, register this device with Face ID / fingerprint / screen lock. The apps open once the admin approves this device.")}</p>
<button id="enroll">${L("登記呢部裝置", "Register this device")}</button></div>`;
  }
  const waiting = device === "pending" || (device === "approved" && shown.some((id) => !user.ok[id]));
  const body = `<h1>${esc(user.name || L("你好", "Hello"))}</h1>
<p class="mute">${L("呢頁係你自己嘅鑰匙頁。", "This is your own key page.")}</p>${dev}${cards}
<p class="err" id="err" role="alert"></p>
${device === "approved" && waiting ? `<p class="mute">${L("已經通知管理員。批准之後呢頁會自動更新，唔使閂。", "The admin has been notified. This page updates by itself once approved — no need to close it.")}</p>` : ""}
<div class="note mute"><p>${user.noPasskey
    ? `<b>${L(`呢條連結到 ${esc(user.noPasskeyUntil)}（Winnipeg 時間）之前唔使登記裝置，邊部機開都得。`, `Until ${esc(user.noPasskeyUntil)} (Winnipeg time) this link works on any device, no registration needed.`)}</b>${L("所以千祈唔好畀其他人，亦唔好 share 出去。過咗期就要用 Face ID／指紋登記裝置。", " So never give it to anyone else or share it. After that you'll need to register a device with Face ID / fingerprint.")}`
    : `<b>${L("呢條連結只可以喺你登記咗嘅裝置用。", "This link only works on devices you registered.")}</b>${L("畀咗其他人都開唔到，只會通知管理員。", " Anyone else who gets it can't open it — the admin just gets notified.")}`}</p>
<p>${L("撳「開啟」之後，喺 Safari 撳「分享 → 加入主畫面」（Android：Chrome 選單 → 加到主畫面），以後由主畫面開就得。", "After tapping \"Open\", in Safari tap Share → Add to Home Screen (Android: Chrome menu → Add to Home screen), then open it from your home screen.")}</p></div>`;
  const cfg = {
    rpId: passkey.rpId,
    create: passkey.create,
    get: passkey.get,
    userId: passkey.userId,
    name: user.name || "user",
    creds: passkey.creds,
    state: Object.fromEntries(Object.keys(APPS).map((id) => [id, user.level[id] ?? null])),
    device,
    waiting,
    m: {
      fail: L("做唔到，請再試一次。", "That didn't work — please try again."),
      already: L("呢部裝置已經登記咗，請撳「用 Face ID／指紋解鎖」。", "This device is already registered — tap \"Unlock with Face ID / fingerprint\"."),
      cancelFirst: L("取消咗，或者呢部裝置未設定 Face ID／指紋／螢幕鎖。", "Cancelled, or this device has no Face ID / fingerprint / screen lock set up."),
      cancel: L(
        "呢部裝置搵唔到你嘅 passkey（或者撳咗取消）。第一次用呢部裝置，請撳「登記呢部裝置」。",
        "Your passkey wasn't found on this device (or you cancelled). First time on this device? Tap \"Register this device\".",
      ),
      offline: L("連唔到伺服器，請檢查網絡再試。", "Can't reach the server — check your connection and try again."),
      other: L("做唔到：", "That didn't work: "),
      noWebauthn: L(
        "呢個瀏覽器用唔到 Face ID／指紋登入，請用最新版 Safari 或者 Chrome。",
        "This browser can't sign in with Face ID / fingerprint — please use the latest Safari or Chrome.",
      ),
    },
  };
  const script = `${inAppScript(L)}
const C=${json(cfg)},T0=Date.now(),key=new URLSearchParams(location.search).get("key")||"",err=document.getElementById("err");
const enc=(b)=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
const dec=(s)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((s.length+3)%4)),(c)=>c.charCodeAt(0));
const post=(b)=>fetch("/api/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...b,key})});
const sleep=(ms)=>new Promise((r)=>setTimeout(r,ms));
const standalone=()=>matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
async function settle(){ // wait until the server (any instance) sees this device, then reload
for(let i=0;i<8;i++){try{const r=await post({action:"status"});if(r.ok&&(await r.json()).device!=="none")break}catch{}await sleep(1500)}
location.reload()}
async function send(body){const r=await post(body);const j=await r.json().catch(()=>({}));
if(!r.ok)throw Object.assign(new Error((j.error&&j.error.message)||C.m.fail),{name:"Server"});return j}
function say(e,first){err.textContent=e.name==="Server"?e.message
:e.name==="InvalidStateError"?C.m.already
:e.name==="NotAllowedError"?(first?C.m.cancelFirst:C.m.cancel)
:e.name==="TypeError"?C.m.offline:C.m.other+e.message}
function wire(id,run){const b=document.getElementById(id);if(!b)return;b.addEventListener("click",async()=>{
if(Date.now()-T0>9*60e3){location.reload();return}
if(!window.PublicKeyCredential){err.textContent=C.m.noWebauthn;return}
err.textContent="";document.querySelectorAll(".dev button").forEach((x)=>x.disabled=true);
try{await run();await settle()}catch(e){say(e,id==="enroll")}
document.querySelectorAll(".dev button").forEach((x)=>x.disabled=false)})}
wire("enroll",async()=>{const c=await navigator.credentials.create({publicKey:{
challenge:dec(C.create),rp:{id:C.rpId,name:"Demo Co. 倉庫／團購／落貨"},user:{id:dec(C.userId),name:C.name,displayName:C.name},
pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],
authenticatorSelection:{residentKey:"preferred",userVerification:"required"},attestation:"none",timeout:120000,
excludeCredentials:C.creds.map((id)=>({type:"public-key",id:dec(id)}))}});
await send({action:"passkey-create",standalone:standalone(),credential:{id:c.id,clientDataJSON:enc(c.response.clientDataJSON),attestationObject:enc(c.response.attestationObject)}})});
wire("unlock",async()=>{const c=await navigator.credentials.get({publicKey:{challenge:dec(C.get),rpId:C.rpId,userVerification:"required",timeout:120000,
allowCredentials:C.creds.map((id)=>({type:"public-key",id:dec(id)}))}});
await send({action:"passkey-get",credential:{id:c.id,clientDataJSON:enc(c.response.clientDataJSON),authenticatorData:enc(c.response.authenticatorData),signature:enc(c.response.signature)}})});
if(C.waiting)setInterval(async()=>{try{const r=await post({action:"status"});if(!r.ok)return;const j=await r.json();
if(j.device!==C.device||Object.keys(C.state).some((a)=>j.apps[a]&&(j.apps[a].level??null)!==C.state[a]))location.reload()}catch{}},20000);`;
  return shell(lang, L("我的鑰匙", "My key"), body, script, iconHead("key", L("我的鑰匙", "My key")));
}

/** /?admin=… — the owner's page, two tabs:
 *  批准: everyone in 鑰匙 with their devices, new requests / devices first —
 *    pick 閱讀／寫入 per app, approve / disable / delete devices, delete a
 *    person (same as editing 鑰匙 / 裝置 by hand);
 *  邀請連結: pick the apps, make an invite link to share, and see / stop
 *    the links made so far (all in 鑰匙簿 邀請 tab). */
export function adminPage(lang = "zh") {
  const L = (zh, en) => (lang === "en" ? en : zh);
  const appRow = (id, on) =>
    `<label class="chk"><input type="checkbox" name="app" value="${id}"${on ? " checked" : ""} /><img src="/icons/${id}.svg" alt="" />${esc(L(APPS[id].title, APPS[id].titleEn))}</label>`;
  // 倉庫存貨 is one app with a checkbox per part (存貨／出入記錄, 落貨).
  const pickApps = PAGE_IDS.map((page) => {
    const apps = appsOnPage(page);
    if (apps.length === 1) return appRow(page, page === "stock");
    return `<div class="gh"><img src="/icons/${page}.svg" alt="" />${esc(L(APPS[page].title, APPS[page].titleEn))}</div>${apps
      .map((id) => `<label class="chk sub"><input type="checkbox" name="app" value="${id}"${id === "stock" ? " checked" : ""} />${esc(L(APPS[id].part, APPS[id].partEn))}</label>`)
      .join("")}`;
  }).join("");
  const body = `<h1>${L("管理", "Admin")}</h1>
<div class="tabs" role="tablist"><button type="button" role="tab" id="tabPeople" data-tab="people" aria-controls="people-tab">${L("批准", "Approve")}<span class="count" id="count" hidden></span></button><button type="button" role="tab" id="tabInvites" data-tab="invites" aria-controls="invites-tab">${L("邀請連結", "Invite links")}</button></div>
<section id="people-tab" role="tabpanel" aria-labelledby="tabPeople">
<p class="mute">${L("每樣揀「閱讀」（只睇）或「寫入」（可以改）——倉庫入面「存貨／出入記錄」同「落貨」分開揀——再批准佢部裝置。<span class=\"tag\">●</span> = 佢有申請。", "Pick View or Edit for each — inside Warehouse, Stock & log and Order slips are set separately — then approve their device. <span class=\"tag\">●</span> = they asked for it.")}</p>
<p class="err" id="peopleErr" role="alert"></p>
<p id="npBox" hidden></p>
<div id="pendBox" hidden><h2>${L("等緊批准", "Waiting for approval")}</h2><div id="pending"></div></div>
<p class="mute" id="allDone" hidden>${L("冇嘢等緊批准 ✓", "Nothing waiting for approval ✓")}</p>
<div id="restBox" hidden><h2>${L("全部用家", "Everyone")}</h2>
<input type="text" class="q" id="q" placeholder="${L("搵名…", "Search names…")}" aria-label="${L("搵名", "Search names")}" autocomplete="off" hidden />
<div id="people" class="plist"><p class="mute">${L("載入緊…", "Loading…")}</p></div></div>
<div class="note mute"><p>${L("同喺鑰匙簿「鑰匙」／「裝置」tab 改一樣，最多 30 秒生效。唔認識嘅人或者裝置：唔好批准，刪咗佢。", "Same as editing the 鑰匙 / 裝置 tabs in the key book; takes effect within 30 s. Someone or a device you don't recognise: don't approve — delete it.")}</p></div>
</section>
<section id="invites-tab" role="tabpanel" aria-labelledby="tabInvites" hidden>
<p class="mute">${L("揀佢可以申請邊個 app，整一條新連結 WhatsApp 畀佢。佢申請咗之後，喺「批准」tab 批准佢。", "Pick which apps they can ask for, make a new link and send it to them. After they apply, approve them in the Approve tab.")}</p>
<form id="f" class="box" novalidate>
<b>${L("可以申請", "Can ask for")}</b>
${pickApps}
<label style="margin-top:10px">${L("畀邊個（可以唔填，只係俾你記）", "Who it's for (optional, just for you)")}<input type="text" name="note" maxlength="40" autocomplete="off" /></label>
<div class="two">
<label>${L("可以用幾多次", "Number of uses")}<select name="uses"><option value="1" selected>${L("1 次", "Once")}</option><option value="5">${L("5 次", "5 times")}</option><option value="20">${L("20 次", "20 times")}</option><option value="">${L("唔限", "No limit")}</option></select></label>
<label>${L("有效期", "Expires after")}<select name="days"><option value="1">${L("1 日", "1 day")}</option><option value="7" selected>${L("7 日", "7 days")}</option><option value="30">${L("30 日", "30 days")}</option><option value="">${L("唔限", "Never")}</option></select></label>
</div>
<p class="err" id="err" role="alert"></p>
<button type="submit">${L("整條連結", "Make link")}</button></form>
<div id="out" class="box" hidden><b>${L("新連結", "New link")}<span class="mute" id="outApps" style="font-weight:400"></span></b>
<input type="text" class="link" id="link" readonly aria-label="${L("新連結", "New link")}" />
<div class="acts"><button type="button" id="copy">${L("複製", "Copy")}</button><a class="btn wa" id="wa" target="_blank" rel="noopener noreferrer">WhatsApp</a><button type="button" id="share" class="ghost" hidden>${L("分享…", "Share…")}</button></div></div>
<h2>${L("整咗嘅連結", "Links made")}</h2>
<p class="mute" id="empty" hidden>${L("未有。", "None yet.")}</p>
<div id="list"><p class="mute">${L("載入緊…", "Loading…")}</p></div>
<button type="button" id="cleanup" class="ghost" hidden></button>
<p class="err" id="listErr" role="alert"></p>
<div id="legacyBox" hidden><h2>${L("舊邀請碼", "Old invite codes")}</h2>
<p class="mute">${L("以前「設定」tab 嘅固定邀請碼，之前 share 咗出去嘅連結仲用得。移除 = 即刻用唔到（已經申請咗嘅人唔受影響）。", "The fixed codes from the 設定 tab. Links you shared with them still work. Remove = they stop working at once (people who already applied aren't affected).")}</p>
<div id="legacy"></div></div>
<div class="note mute"><p>${L("停用 = 條連結即刻用唔到（已經申請咗嘅人唔受影響，佢哋喺「批准」tab 管）。連結都記喺鑰匙簿「邀請」tab，喺嗰度刪行一樣係停用。", "Stop = the link stops working at once (people who already applied aren't affected — manage them in the Approve tab). Links are also kept in the key book's 邀請 tab; deleting a row there stops it too.")}</p></div>
</section>
<div class="note mute"><p>${L("呢頁嘅網址係你自己用嘅，唔好畀人。換網址：喺「設定」tab 改「管理碼」。", "This page's address is for you only — don't share it. To change it, edit 管理碼 in the 設定 tab.")}</p></div>`;
  const cfg = {
    apps: Object.fromEntries(Object.keys(APPS).map((id) => [id, L(APPS[id].title, APPS[id].titleEn)])),
    short: Object.fromEntries(Object.keys(APPS).map((id) => [id, L(APPS[id].label, APPS[id].titleEn)])),
    // pages as people see them, each with the permissions (apps) it holds
    groups: PAGE_IDS.map((page) => ({ page, apps: appsOnPage(page) })),
    part: Object.fromEntries(Object.keys(APPS).filter((id) => APPS[id].part).map((id) => [id, L(APPS[id].part, APPS[id].partEn)])),
    partShort: Object.fromEntries(Object.keys(APPS).filter((id) => APPS[id].part).map((id) => [id, L(APPS[id].partShort, APPS[id].partShortEn)])),
    npDays: NO_PASSKEY_DAYS,
    m: {
      pick: L("最少揀一個 app。", "Pick at least one app."),
      fail: L("做唔到，請再試一次。", "That didn't work — please try again."),
      offline: L("連唔到伺服器，請檢查網絡再試。", "Can't reach the server — check your connection and try again."),
      gone: L("呢個管理頁已經用唔到（管理碼改咗或者清空咗）。", "This admin page no longer works (管理碼 was changed or cleared)."),
      copied: L("複製咗", "Copied"),
      copy: L("複製", "Copy"),
      stop: L("停用", "Stop"),
      confirm: L("停用呢條連結？之後用佢開會見到死網頁。", "Stop this link? Opening it will then show the dead page."),
      ok: L("用得", "Active"),
      expired: L("過咗期", "Expired"),
      used: L("用完", "Used up"),
      made: L("整咗：", "Made: "),
      until: L("到期：", "Expires: "),
      never: L("唔會過期", "never expires"),
      uses: L("已用：", "Used: "),
      unlimited: L("（唔限次數）", " (no limit)"),
      forWho: L("畀：", "For: "),
      waText: L("你好！撳呢條連結申請用 {apps}：", "Hi! Tap this link to request access to {apps}: "),
      old: L("舊邀請碼", "Old code"),
      fixed: L("「設定」tab · 唔限次數 · 唔會過期", "設定 tab · no limit · never expires"),
      removeOld: L("移除", "Remove"),
      confirmOld: L("移除呢個舊邀請碼？之前用佢 share 出去嘅連結會變死網頁。", "Remove this old code? Links shared with it will show the dead page."),
      cleanup: L("清走過咗期／用完嘅（{n} 條）", "Clear expired / used-up links ({n})"),
      confirmCleanup: L("清走 {n} 條過咗期／用完嘅連結？", "Clear {n} expired / used-up links?"),
      sep: L("、", ", "),
      time: L("（Winnipeg 時間）", " (Winnipeg time)"),
      none: L("冇", "None"),
      read: L("閱讀", "View"),
      write: L("寫入", "Edit"),
      askedFor: L("有申請", "Requested"),
      at: L("申請時間：", "Applied: "),
      noDev: L("未登記裝置（佢要喺鑰匙頁撳「登記呢部裝置」）", "No device yet (they tap \"Register this device\" on their key page)"),
      approve: L("批准", "Approve"),
      disable: L("停用", "Disable"),
      remove: L("刪除", "Delete"),
      removePerson: L("刪除呢個人", "Delete this person"),
      confirmOff: L("停用「{d}」？呢部裝置即刻開唔到 app，之後可以再批准。", "Disable \"{d}\"? This device can't open the apps until you approve it again."),
      confirmDev: L("刪除「{d}」？佢要喺嗰部機重新登記先用得返。", "Delete \"{d}\"? They'll have to register it again to use it."),
      confirmPerson: L("刪除「{n}」？佢條 key 同所有裝置即刻用唔到，冇得還原。", "Delete \"{n}\"? Their key and every device stop working at once. This can't be undone."),
      noApps: L("未批准任何 app", "no apps approved"),
      nDevices: L("{n} 部", "{n} dev."),
      noName: L("（冇名）", "(no name)"),
      nobody: L("未有人申請。", "Nobody has applied yet."),
      device: L("裝置", "Device"),
      np: L("免 Passkey", "No passkey"),
      npHint: L("開咗 = 條連結邊部機都開到，唔使登記裝置；到期自動關", "On = their link opens on any device, no registration; turns itself off when it expires"),
      npOff: L("關", "Off"),
      npN: L("{d} 日", "{d} days"),
      npUntil: L("到 {t} · 仲有 {d} 日", "Until {t} · {d} days left"),
      npOld: L("{t} 已經過咗期，而家要 passkey", "Expired {t} — passkey needed now"),
      npOldPill: L("免 Passkey 過咗期", "No passkey expired"),
      npTill: L("到 {t}", "until {t}"),
      npDev: L("免 Passkey：唔使登記裝置", "No passkey: no device needed"),
      confirmNp: L(
        "「{n}」免 Passkey {d} 日？\n\n呢 {d} 日佢條連結喺邊部機都開到，唔使 Face ID／指紋，你亦唔會收到新裝置 email。條連結畀咗人，嗰個人都入得。過咗 {d} 日自動變返要 passkey。\n\n只開畀真係用唔到 passkey 嘅人，最好淨係畀「閱讀」。",
        "No passkey for \"{n}\" for {d} days?\n\nFor {d} days their link opens on any device without Face ID / fingerprint, and you won't get new-device emails. Anyone they pass the link to gets in too. After {d} days it needs a passkey again by itself.\n\nOnly for people who really can't use passkeys — View access is safest.",
      ),
      npList: L("免 Passkey（{n} 人）：", "No passkey ({n}): "),
    },
  };
  const script = `
const C=${json(cfg)},M=C.m,admin=new URLSearchParams(location.search).get("admin")||"";
const $=(id)=>document.getElementById(id),f=$("f"),err=$("err");
const el=(tag,attrs={},...kids)=>{const e=document.createElement(tag);for(const[k,v]of Object.entries(attrs))if(k==="class")e.className=v;else e.setAttribute(k,v);for(const k of kids)e.append(k);return e};
const linkOf=(code)=>location.origin+"/?invite="+encodeURIComponent(code);
// 倉庫存貨 is one app: its parts go in brackets — 倉庫存貨（存貨／出入記錄、落貨）
const groupsOf=(apps)=>C.groups.filter((g)=>g.apps.some((a)=>apps.includes(a)));
const names=(apps)=>groupsOf(apps).map((g)=>g.apps.length>1?C.apps[g.page]+"（"+g.apps.filter((a)=>apps.includes(a)).map((a)=>C.part[a]).join(M.sep)+"）":C.apps[g.page]).join(M.sep);
const icons=(apps)=>groupsOf(apps).map((g)=>el("img",{src:"/icons/"+g.page+".svg",alt:""}));
async function call(body){let r;try{r=await fetch("/api/access",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...body,admin})})}
catch{throw new Error(M.offline)}const j=await r.json().catch(()=>({}));
if(r.status===404&&!body.code&&!body.label&&!body.user&&!body.device)throw new Error(M.gone);if(!r.ok)throw Object.assign(new Error((j.error&&j.error.message)||M.fail),{status:r.status});return j}
async function copy(text,btn){try{await navigator.clipboard.writeText(text)}catch{const t=el("textarea");t.value=text;document.body.append(t);t.select();document.execCommand("copy");t.remove()}
const was=btn.textContent;btn.textContent=M.copied+" ✓";setTimeout(()=>btn.textContent=was,1600)}
function show(inv){const link=linkOf(inv.code);$("out").hidden=false;$("link").value=link;$("outApps").textContent=" · "+names(inv.apps);
$("wa").href="https://wa.me/?text="+encodeURIComponent(M.waText.replace("{apps}",names(inv.apps))+link);
$("copy").onclick=()=>copy(link,$("copy"));
if(navigator.share){$("share").hidden=false;$("share").onclick=()=>navigator.share({text:M.waText.replace("{apps}",names(inv.apps)),url:link}).catch(()=>{})}
$("out").scrollIntoView({behavior:"smooth",block:"nearest"})}
function render(d){const list=$("list");list.replaceChildren();$("empty").hidden=d.invites.length>0;
for(const i of d.invites){const head=el("div",{class:"head"},...icons(i.apps));
head.append(el("b",{},names(i.apps)),el("span",{class:"pill "+(i.state==="ok"?"ok":"no")},M[i.state]));
const meta=[];if(i.note)meta.push(M.forWho+i.note);meta.push(M.uses+i.used+(i.max?" / "+i.max:M.unlimited));
meta.push(M.made+i.created);meta.push(i.expires?M.until+i.expires:M.never);
const acts=el("div",{class:"acts"});
if(i.state==="ok"){const c=el("button",{type:"button",class:"ghost"},M.copy);c.onclick=()=>copy(linkOf(i.code),c);acts.append(c)}
const s=el("button",{type:"button",class:"danger"},M.stop);
s.onclick=async()=>{if(!confirm(M.confirm))return;s.disabled=true;$("listErr").textContent="";
try{await call({action:"admin-revoke",code:i.code});await load()}catch(e){$("listErr").textContent=e.message;s.disabled=false}};acts.append(s);
list.append(el("div",{class:"box inv"+(i.state==="ok"?"":" off")},head,el("p",{class:"meta"},meta.join(" · ")),acts))}
const dead=d.invites.filter((i)=>i.state!=="ok").length,cl=$("cleanup");cl.hidden=!dead;cl.disabled=false;cl.textContent=M.cleanup.replace("{n}",dead);
cl.onclick=async()=>{if(!confirm(M.confirmCleanup.replace("{n}",dead)))return;cl.disabled=true;$("listErr").textContent="";
try{await call({action:"admin-cleanup"});await load()}catch(e){$("listErr").textContent=e.message;cl.disabled=false}};
const lg=$("legacy");lg.replaceChildren();$("legacyBox").hidden=!d.legacy.length;
for(const o of d.legacy){const head=el("div",{class:"head"},...icons(o.apps));
head.append(el("b",{},names(o.apps)),el("span",{class:"pill no"},M.old));
const x=el("button",{type:"button",class:"danger"},M.removeOld);
x.onclick=async()=>{if(!confirm(M.confirmOld))return;x.disabled=true;$("listErr").textContent="";
try{await call({action:"admin-remove-legacy",label:o.label});await load()}catch(e){$("listErr").textContent=e.message;x.disabled=false}};
lg.append(el("div",{class:"box inv"},head,el("p",{class:"meta"},o.label+" · "+M.fixed),el("div",{class:"acts"},x)))}}
// --- 批准 tab: people + their devices ---
const opened=new Set();let people=[];
const lv=(p,a)=>p.level[a]??null;
const day=(t)=>String(t||"").slice(5); // "2026-11-27 23:46" → "11-27 23:46"
// Whole days (rounded up) until a Winnipeg time (fixed UTC−5, like the server).
const daysLeft=(t)=>Math.max(1,Math.ceil((Date.parse(String(t).replace(" ","T")+":00Z")+5*3600e3-Date.now())/864e5));
const npPill=(p)=>p.noPasskey?[el("span",{class:"pill warn",title:M.npTill.replace("{t}",p.noPasskeyUntil)},M.np)]:p.noPasskeyUntil?[el("span",{class:"pill old"},M.npOldPill)]:[];
function personBody(p,card){const kids=[];
const segOf=(a,label)=>{const seg=el("div",{class:"seg",role:"group","aria-label":label});
for(const[v,t]of[[null,M.none],["read",M.read],["write",M.write]]){const on=lv(p,a)===v;
const b=el("button",{type:"button",class:on?"on":"","aria-pressed":String(on),"data-app":a,"data-level":v??""},t);
b.onclick=()=>{if(lv(p,a)!==v)act(card,{action:"admin-set-level",user:p.id,app:a,level:v})};seg.append(b)}return seg};
const nameOf=(a,text)=>{const n=el("span",{class:"n"},text);if(p.requested[a])n.append(el("span",{class:"tag",title:M.askedFor,"aria-label":M.askedFor},"●"));return n};
// One block per app people see; 倉庫 has a row per part (存貨／出入記錄, 落貨).
for(const g of C.groups){const icon=el("img",{src:"/icons/"+g.page+".svg",alt:""});
if(g.apps.length===1){const a=g.apps[0];kids.push(el("div",{class:"app"},icon,nameOf(a,C.short[a]),segOf(a,C.apps[a])));continue}
kids.push(el("div",{class:"app grp"},icon,el("span",{class:"n"},C.short[g.page])));
for(const a of g.apps)kids.push(el("div",{class:"app sub"},nameOf(a,C.part[a]),segOf(a,C.apps[g.page]+" · "+C.part[a])))}
{const seg=el("div",{class:"seg",role:"group","aria-label":M.np});
for(const d of [0,...C.npDays]){const on=!d&&!p.noPasskey;
const b=el("button",{type:"button",class:on?"on":"","aria-pressed":String(on),"data-np":String(d)},d?M.npN.replace("{d}",d):M.npOff);
b.onclick=()=>{if(on)return;if(d&&!p.noPasskey&&!confirm(M.confirmNp.replace("{n}",p.name||M.noName).replaceAll("{d}",d)))return;act(card,{action:"admin-no-passkey",user:p.id,days:d})};seg.append(b)}
const old=!p.noPasskey&&!!p.noPasskeyUntil,hint=p.noPasskey?M.npUntil.replace("{t}",day(p.noPasskeyUntil)).replace("{d}",daysLeft(p.noPasskeyUntil)):old?M.npOld.replace("{t}",day(p.noPasskeyUntil)):M.npHint;
kids.push(el("div",{class:"np"+(p.noPasskey?" on":old?" old":"")},el("span",{class:"n"},M.np,el("span",{},hint)),seg))}
if(p.noPasskey&&!p.devices.length)kids.push(el("p",{class:"mute nodev"},M.npDev));
else if(!p.devices.length)kids.push(el("p",{class:"mute nodev"},M.noDev));
for(const d of p.devices){const label=d.label||M.device,row=el("div",{class:"dv"},el("div",{class:"t"},label,el("span",{},day(d.at))));
if(!d.ok){const b=el("button",{type:"button","data-act":"approve"},M.approve);b.onclick=()=>act(card,{action:"admin-device",device:d.id,ok:true});row.append(b)}
else{const b=el("button",{type:"button",class:"ghost","data-act":"disable"},M.disable);b.onclick=()=>{if(confirm(M.confirmOff.replace("{d}",label)))act(card,{action:"admin-device",device:d.id,ok:false})};row.append(b)}
const x=el("button",{type:"button",class:"danger","data-act":"remove"},M.remove);x.onclick=()=>{if(confirm(M.confirmDev.replace("{d}",label)))act(card,{action:"admin-remove-device",device:d.id})};row.append(x);
kids.push(row)}
kids.push(el("p",{class:"err",role:"alert"}));return kids}
function personHead(p,card,named=true){const del=el("button",{type:"button",class:"link","data-act":"remove-person"},M.removePerson);
del.onclick=()=>{if(confirm(M.confirmPerson.replace("{n}",p.name||M.noName)))act(card,{action:"admin-remove-person",user:p.id})};
const when=el("span",{class:"when"},(named?"":M.at)+day(p.asked));
return el("div",{class:"head"},...(named?[el("b",{},p.name||M.noName)]:[]),...(named?npPill(p):[]),when,del)}
function personCard(p){if(p.pending){const card=el("div",{class:"box person wait","data-id":p.id});card.append(personHead(p,card),...personBody(p,card));return card}
const card=el("details",{class:"person","data-id":p.id});if(opened.has(p.id))card.open=true;
card.ontoggle=()=>{card.open?opened.add(p.id):opened.delete(p.id)};
const lvName=(a)=>lv(p,a)==="write"?M.write:M.read;
const lvl=C.groups.map((g)=>{const on=g.apps.filter((a)=>lv(p,a));if(!on.length)return"";
return g.apps.length>1?C.short[g.page]+"（"+on.map((a)=>C.partShort[a]+" "+lvName(a)).join(M.sep)+"）":C.short[g.page]+" "+lvName(g.apps[0])}).filter(Boolean).join(" · ")||M.noApps;
card.append(el("summary",{},el("b",{},p.name||M.noName),...npPill(p),el("span",{class:"sum"},lvl+" · "+M.nDevices.replace("{n}",p.devices.length))),personHead(p,card,false),...personBody(p,card));return card}
function renderPeople(list){people=list;const pend=list.filter((p)=>p.pending),rest=list.filter((p)=>!p.pending);
const np=list.filter((p)=>p.noPasskey);$("npBox").hidden=!np.length;
$("npBox").replaceChildren(el("b",{},M.npList.replace("{n}",np.length)),np.map((p)=>(p.name||M.noName)+"（"+M.npTill.replace("{t}",day(p.noPasskeyUntil))+"）").join(M.sep));
$("count").textContent=pend.length;$("count").hidden=!pend.length;
$("pendBox").hidden=!pend.length;$("pending").replaceChildren(...pend.map(personCard));
$("allDone").hidden=!!pend.length||!list.length;
const q=$("q").value.trim().toLowerCase();$("q").hidden=rest.length<6;
$("restBox").hidden=!rest.length&&list.length>0;
$("people").replaceChildren(...(list.length?rest.filter((p)=>!q||(p.name||"").toLowerCase().includes(q)).map(personCard):[el("p",{class:"mute"},M.nobody)]))}
$("q").addEventListener("input",()=>renderPeople(people));
async function act(card,body){const btns=card.querySelectorAll("button");btns.forEach((b)=>b.disabled=true);const err=card.querySelector(".err");err.textContent="";
try{renderPeople((await call(body)).people);$("peopleErr").textContent=""}catch(e){btns.forEach((b)=>b.disabled=false);err.textContent=e.message;
if(e.status===404)setTimeout(load,1500)}}
// --- tabs ---
function showTab(t){for(const b of document.querySelectorAll(".tabs button"))b.setAttribute("aria-selected",String(b.dataset.tab===t));
$("people-tab").hidden=t!=="people";$("invites-tab").hidden=t!=="invites";
try{localStorage.setItem("admin.tab",t)}catch{}history.replaceState(null,"",location.pathname+location.search+"#"+t)}
for(const b of document.querySelectorAll(".tabs button"))b.addEventListener("click",()=>showTab(b.dataset.tab));
addEventListener("hashchange",()=>{const t=location.hash.slice(1);if(t==="people"||t==="invites")showTab(t)});
{let t=location.hash.slice(1);if(t!=="people"&&t!=="invites"){t="people";try{if(localStorage.getItem("admin.tab")==="invites")t="invites"}catch{}}showTab(t)}
let retry=0,loadedAt=0; // Google's per-minute limit: the list tries again by itself
async function load(){clearTimeout(retry);try{const d=await call({action:"admin-list"});loadedAt=Date.now();render(d);renderPeople(d.people);$("listErr").textContent="";$("peopleErr").textContent=""}
catch(e){$("list").replaceChildren();$("listErr").textContent=e.message;if(!people.length)$("people").replaceChildren();$("peopleErr").textContent=e.message;
if(e.status===429)retry=setTimeout(load,30000)}}
// Back on this page (e.g. from the 新申請 email): show what's new.
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&Date.now()-loadedAt>15000)load()});
f.addEventListener("submit",async(e)=>{e.preventDefault();err.textContent="";
const apps=[...f.querySelectorAll("input[name=app]:checked")].map((x)=>x.value);
if(!apps.length){err.textContent=M.pick;return}
const num=(n)=>{const v=f.elements.namedItem(n).value;return v===""?null:Number(v)};
const b=f.querySelector("button[type=submit]");b.disabled=true;
try{const{invite}=await call({action:"admin-create",apps,note:f.elements.namedItem("note").value,uses:num("uses"),days:num("days")});
f.elements.namedItem("note").value="";show(invite);await load()}catch(e){err.textContent=e.message}b.disabled=false});
load();`;
  return shell(lang, L("管理", "Admin"), body, script, iconHead("admin", L("邀請", "Invites")));
}
