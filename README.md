# Internal App Demo — Warehouse Stock · Group Buy Pickup

**English** · [中文](README.zh-HK.md)

Two mobile-first internal tools I built for a small food business: a **warehouse stock** app and a
**weekly group-buy pickup counter**. In production a Google Sheet is the database (staff keep editing the
Sheet as usual; the apps read and write it live). This repository is the portfolio copy: the business
name and real data have been removed, and the apps can run in a **demo mode** with sample data, so no
Google account or server is needed.

**Live demo:** <https://stephenyctsedev.github.io/Portfolio/demos/internal-app/>

**Run it yourself:** open [`docs/index.html`](docs/index.html) in a browser, or publish the `docs/` folder
(GitHub Pages → *Deploy from branch* → `main` / `docs`, or import the repo into Vercel — `vercel.json`
is set up for the demo).

| App | Source | What it does |
| --- | --- | --- |
| **Warehouse Stock** | [`artifacts/warehouse/`](artifacts/warehouse/) | Stock list grouped by storage location, stock in / out, stocktake, multi-select bulk edits, camera barcode scanning, low-stock alerts, shelf-refill flags (with "refilled −1"), per-item movement history; plus an **Order slips** section: each day's order against what was delivered (short / over / not arrived), item names joined live from the stock Sheet, search across every day |
| **Group Buy Pickup** | [`artifacts/groupbuy/`](artifacts/groupbuy/) | One Sheet tab per week (newest first), search by order number or name / product, swipe-to-confirm pickup with a timestamp, filter by customer, product or note, internal staff notes per order |
| **Invite links & approvals** (web app) | [`api/_ui.js`](api/_ui.js) | The owner's admin page: approve new people and devices (view / edit per app — warehouse stock and order slips separately — disable / delete devices, delete people, time-limited "no passkey") and make invite links (apps, number of uses, expiry; copy / WhatsApp; stop, clear dead links); plus the request form a link opens and the person's own key page |

Both apps have a Chinese / English language switch.

## Highlights

- **Google Sheet as the database, with no sync layer.** Every write re-reads the Sheet, finds the row by its
  key (item code / order number — never a remembered row number), and sends only the changed cells in a
  single atomic `batchUpdate`, so staff editing the Sheet by hand at the same time can't be overwritten.
- **Three builds from one codebase** (esbuild `define` flags):
  - *Claude Artifact* — a single self-contained HTML file that talks to Google Sheets through the viewer's
    own claude.ai connector, so the repo holds no credentials.
  - *Vercel web app* (`__WEB__`) — serverless API with a Google service account, per-person keys approved in
    a private "key book" Sheet, per-app read / write levels enforced on the server, and **passkey
    (WebAuthn) device binding** verified without external libraries ([`api/`](api/)).
  - *Portfolio demo* (`__DEMO__`) — the same apps on an in-browser stand-in for the Sheets API
    ([`artifacts/shared/demo-store.ts`](artifacts/shared/demo-store.ts)) seeded with fictional data
    ([`demo-data.ts`](artifacts/shared/demo-data.ts)) and saved in `localStorage`.
- **Joins across two Sheets at read time.** The order slips store only codes and quantities; names, pack
  sizes and units are looked up live from the stock Sheet, so a new stock item shows up on old order slips
  with no back-filling. A Sheet formula marks codes missing from stock, and the app never overwrites it
  with text by mistake (it reads the cell both formatted and as `FORMULA`).
- **Phone-first UI:** React 19 + TanStack Query + Tailwind CSS 4, dark mode, large tap targets,
  swipe-to-confirm to prevent accidental pickups, home-screen icons and iPhone launch screens.
- **Tests:** Playwright end-to-end tests against a fake Google Sheets API and simulated Face ID
  ([`artifacts/test/`](artifacts/test/)).

## Demo mode

```bash
npm --prefix artifacts ci --legacy-peer-deps
npm run build:demo        # → docs/index.html, docs/warehouse.html, docs/groupbuy.html,
                          #   docs/invites.html, docs/invite.html, docs/key.html
```

The invite pages in the demo are the real server pages from [`api/_ui.js`](api/_ui.js), rendered in the
browser by [`artifacts/demo/access.js`](artifacts/demo/access.js), which answers `/api/access` from
`localStorage` with sample invite links and sample people (two of them waiting for approval, and a
shared warehouse PC on "no passkey"). You can
approve or change people on the admin page's Approve tab, make a link, open it, request a key, and then
approve yourself as the owner on the Approve tab (keep the key page open in another tab: it updates by
itself) or with a shortcut button on the key page. The demo skips the passkey (Face ID / fingerprint)
step: applying counts as registering this browser as a device waiting for approval.

The warehouse demo includes the Order slips section on a sample order Sheet of three days (received,
short, over, not arrived, a code missing from stock, a handwritten line with no code); the demo store
evaluates the Sheet's "not in stock" formula itself.

Everything in the demo is fictional. Changes are kept only in your browser; **Reset data** at the top
of each app restores the sample data. The demo never contacts Google.

The original server deployment config is kept as [`vercel.server.json`](vercel.server.json)
(rename it to `vercel.json` to deploy the full web app with keys and passkeys).

## History

The full commit history is kept, from the first prototype through the Muse Space versions to the
Claude Artifact and Vercel builds. Names identifying the original business, its spreadsheet IDs and its
customers have been replaced throughout ("Demo Co.", `DEMO_WAREHOUSE_SHEET_ID`, …).

---

# Project documentation

The rest of this file is the working documentation written for the business owner, translated into
English. The staff work in Chinese, so Sheet names, tab names and values the code looks for are
Chinese; they are shown in `code` with a translation, because the code matches them exactly.

This repo holds the source of the warehouse, group buy and order slip apps, with their data in Google
Sheets. **Order slips (`落貨記錄`) has been merged into the warehouse app**: one app with three sections,
"Stock / Stock log / Order slips" (a bottom tab bar on phones, tabs under the title on computers), so
there are now two apps. Warehouse and group buy are **Claude Artifacts** (each one an HTML file that runs
inside claude.ai); the "Order slips" section is **web app only**, so the Artifact version of the warehouse
doesn't have it:

| App | Folder | Use | Data source (Google Sheet) |
| --- | --- | --- | --- |
| **Warehouse Stock** (`倉庫存貨`) | [`artifacts/warehouse/`](artifacts/warehouse/) | "Stock" and "Stock log": warehouse inventory, browse stock, stock in / out, stocktake, shelf-refill flags, movement log | `倉庫存貨 - Demo Co.` |
| 　└ Order slips (section) | [`artifacts/warehouse/src/orders/`](artifacts/warehouse/src/orders/) | "Order slips" (`落貨`): the daily order slips, checked against the received quantity and delivery order number (web app only; was the separate "Order slips" app) | `落貨單 - Demo Co.` (names joined live from the stock Sheet) |
| **Group Buy Pickup** (`團購記錄`) | [`artifacts/groupbuy/`](artifacts/groupbuy/) | Weekly group-buy pickup counter: find an order, tick "picked up" | `團購記錄 - Demo Co.` |

All of them run in **direct mode**: the Google Sheet *is* the database. There is no local copy and no sync.
Every read and write goes straight to the Sheet, and if the Sheet can't be reached the app shows an
error instead of guessing. The Artifact page uses the `mcp` capability to call the viewer's own claude.ai
**Google Sheets connector**, so the repo contains no credentials. Build and test steps are in
[`artifacts/README.md`](artifacts/README.md).

> The earlier Muse Space versions (`warehouse-space/`, `group-buy-space/`, along with `AGENTS.md` and
> `DATA-PLAN.md`) have been removed; they are still in the git history.

## Chinese / English language switch

Every page (warehouse, group buy, order slips, the application form, "My key", the admin page) has a `中 | Eng` button in the top
right. One tap switches the language; Chinese is the default. The choice is remembered on the device
(`localStorage`; the web app also sets a `lang` cookie so the form, the key page and the apps agree).
Only the interface is translated: product names, tab names and anything written to the Sheet (such as
movement types and notes) stay in Chinese, and the emails sent to the administrator are in Chinese.
The blank error page has no text, so it has no switch.

To change interface text: the front end uses `t("中文", "English")`
([`artifacts/shared/i18n.tsx`](artifacts/shared/i18n.tsx)), server pages use `L("中文", "English")`
([`api/_ui.js`](api/_ui.js)), and the English API error messages are in [`api/_i18n.js`](api/_i18n.js).

## Vercel web app (one server, two apps)

The same source can be deployed to Vercel as a web app that works without claude.ai. Features and UI are
the same as the Artifact versions (the warehouse app's "Order slips" section exists only in the web app);
the only difference is that the Google Sheets are read and written by the server (with a Google service
account) instead of through each user's claude.ai connector.

### Keys: one per person, each app approved separately (read / write), every device approved by you

Each person has **their own key**, which works only after you approve it in a private Google Sheet
(the **key book**). Warehouse and group buy are approved separately, and **the warehouse is split in two:
"Stock & log" and "Order slips"**; for each you choose **read** (`閱讀`, view only) or **write** (`寫入`,
view and change). The admin page, invite links, the request form and the "My key" page all show it that
way: one "Warehouse" with two rows inside. (Stock and the stock log aren't split: every stock change writes
a log row and editing the log changes the stock, both in the same Sheet, so the server can't tell them
apart.) "Stock & log" covers the "Stock" and "Stock log" sections, "Order slips" covers the "Order slips"
section. A section someone isn't approved for doesn't appear (someone with only order slips sees just
that section and no tab bar); one can be read and the other write, and the "Read only" badge at the top
follows the section on screen.
**You decide which apps someone is invited to**: on your own **admin page** you pick the apps and make an
invite link on the spot; staff can't pick for themselves. The Sheet stores only the key's SHA-256 fingerprint, **never the key itself**; the key is
shown once, on the applicant's phone.

**A key alone is not enough**: every device must register a **passkey** (Face ID / fingerprint / screen
lock), and the app opens only after you tick that device in the "Devices" tab. If someone passes their
link on, the other person's device doesn't have the passkey and can't open the app; at most they can
"register a new device", and you get an email when they do.

**The exception: "no passkey"** (`免 Passkey`, for the odd person whose phone is too old, who only opens
links in WeChat, or who really can't manage Face ID). On their card in the admin page's "Approve" tab, set
"No passkey" to **7 / 30 / 90 days**: for that long **their link opens on any device**, with no device to
register, no Face ID, and no new-device email for you. Read / write is still enforced by the server.
**It turns itself off**: once it expires they need a passkey again (register a device and wait for you,
like everyone else), so you don't have to remember to switch it off. Choosing again before it expires
restarts the count from today (longer or shorter); "Off" = passkey needed straight away. The admin page
shows "until 12-31 12:00 · N days left"; someone whose no-passkey has expired gets a grey "no passkey
expired" badge, so you can see why they suddenly can't get in. The price is that **the link is
everything**: anyone who gets it — forwarded, screenshotted, opened on someone else's device — gets in. So:
- turn it on only for people who really need it, preferably with "View" only;
- the top of the admin page lists everyone on "no passkey" in a red box with their end dates, and each
  card carries a red badge;
- pick the shortest period that works, and only turn it on again if it's still needed;
- if you think the link has leaked: "Delete this person" and send them a new invite ("Off" alone isn't
  enough, because their key doesn't change).

| URL | What it is |
| --- | --- |
| `https://<your-domain>/?admin=<admin-code>` | **Admin page (for you only)**, two tabs: **Approve** (new applications / new devices: choose view / edit, approve / disable / delete devices, delete people) and **Invite links** (pick apps → make an invite link (copy / WhatsApp); see the links you made, stop one, clear the ones that no longer work; remove old invite codes) |
| `https://<your-domain>/?invite=<invite-code>` | Application form: enter a name only (the apps applied for come from the link) → receive a personal key |
| `https://<your-domain>/?key=<their-key>` | "My key" page: register / unlock this device, see which apps are approved, tap "Open" |
| `https://<your-domain>/?app=stock&key=<their-key>` | Warehouse Stock (needs read or write on "Warehouse" or "Order slips" **and** this device ticked; opens on the "Stock" section) |
| `https://<your-domain>/?app=groupbuy&key=<their-key>` | Group Buy Pickup (needs read or write on "Group buy" **and** this device ticked) |
| `https://<your-domain>/?app=orderslip&key=<their-key>` | Old order-slip links / home-screen shortcuts: still work, opening the same warehouse app on the "Order slips" section |

The warehouse app remembers the section you're on (`#stock` / `#log` / `#orders` at the end of the
address), so a reload stays put. On the "My key" page, warehouse and order slips are one "Warehouse Stock"
card with two rows (Stock & log · Order slips), each saying whether it's approved and whether it's view or
edit, and one "Open" button.

**Flow**

1. Open your admin page (`/?admin=<admin-code>`; bookmark it) on the "Invite links" tab, tick what they can apply for
   (Warehouse Stock's "Stock & log", "Order slips", and Group Buy — any combination), choose how many times the link can be used (once / 5 / 20 / no limit,
   default once) and how long it lasts (1 day / 7 days / 30 days / no limit, default 7 days), optionally
   note who it's for → tap "Make link" → "Copy" or "WhatsApp" it to them. Every tap makes a new link,
   recorded in the key book's "Invites" (`邀請`) tab. The admin page can also be added to the home screen
   (indigo key with an amber "+" icon) so it opens in one tap.
2. They enter their name (the form shows which apps they are applying for; they can't change it) → a row
   is added to the "Keys" tab and you get a "new application" email → they land on their own "My key"
   page → they tap "Register this device" and confirm with Face ID / fingerprint → a row is added to the
   "Devices" tab and you get a "new device" email.
3. Open the admin page's "Approve" tab (the number at the top = how many people are waiting); they are
   listed under "Waiting for approval": set "Stock & log" and "Order slips" under "Warehouse", and "Group buy",
   each to view or edit, then tap "Approve"
   on their device (takes effect within 30 seconds). You can skip the admin page and do the same in the
   Sheet: set their cell in the "Keys" tab to read or write, then tick "Approved" in the "Devices" tab.
   Their page checks every 20 seconds and updates by itself once approved.
4. They tap "Open" → in Safari, *Share → Add to Home Screen* (Android: Chrome menu → *Add to Home
   screen*). The first time the home-screen app opens it asks for one Face ID / fingerprint unlock (the
   same passkey, **no second approval needed**).
5. To give them another app later, or raise read to write: open them under "Everyone" at the bottom of
   the admin page's "Approve" tab, or change the "Keys" tab directly.

**New devices**: when someone changes phone, uses a computer, or someone opens a forwarded link on
another device, that device only sees "Confirm this device". Without a passkey it has to "Register this
device" → an unticked row appears in "Devices" and you get a "new device" email. If it's really them,
approve it (tap "Approve" on the admin page, or tick it in "Devices"); if not (the link was passed on),
don't approve it: tap "Delete" on the admin page or delete the row. Devices on the same Apple
ID / Google account sync passkeys automatically: they just tap "Unlock", no new row, no approval.

**Each device needs a Face ID tap every 30 days** (the session cookie lasts 30 days). On iPhone the
home-screen app and Safari are counted separately.

| Device | How it registers / unlocks |
| --- | --- |
| iPhone / iPad | Face ID / Touch ID / passcode (iCloud Keychain) |
| Android | Fingerprint / face / screen-lock PIN (Google Password Manager); a screen lock must be set |
| Mac | Touch ID / login password |
| Windows | Windows Hello (PIN / fingerprint / face); at least a Windows PIN must be set |
| Computer without biometrics | The browser shows a QR code to scan with a registered phone (Bluetooth must be on) |

Shared work computers: a passkey belongs to the machine (and Windows account), not the person. Treat the
computer as one person, for example "Warehouse PC".

**Managing the key book** (for the approval rows, the admin page's "Approve" tab and editing the Sheet do
the same thing; use either)

| You want to | Admin page "Approve" tab | In the Sheet |
| --- | --- | --- |
| Let someone view an app | Set that row to "View" (under Warehouse, "Stock & log" and "Order slips" are separate) | "Keys" tab: set their "Warehouse" (B) / "Group buy" (C) / "Order slips" (G) cell to read (allowed even for an app they didn't apply for) |
| Let someone change an app | Set it to "Edit" | Same, choose write |
| Take away access to an app | Set it to "None" | "Keys" tab: clear that cell |
| Approve a device | Tap "Approve" on the device | "Devices" tab: tick "Approved" |
| Block a device (lost phone, unknown device) | "Disable", or "Delete" (deleted = must register again) | "Devices" tab: untick it, or delete the row |
| Let someone skip the passkey (see the risks above) | On their card, set "No passkey" to 7 / 30 / 90 days (the first time it asks you to confirm); it turns itself off when it expires; "Off" = passkey needed at once | "Keys" tab: type the end time in column H (for example `2026-12-31 18:00`, Winnipeg time); clear it = passkey needed |
| Revoke a whole key (someone leaves) | "Delete this person" (removes all their device rows too) | "Keys" tab: delete their row → the link becomes a blank page at once and all their devices stop working |
| Make a new invite link | Admin page "Invite links" tab: pick apps → "Make link" |
| Stop an invite link | Admin page: tap "Stop", or delete that row in the "Invites" tab |
| Clear expired / used-up links | Admin page: tap "Clear expired / used-up links" (deletes only the rows that no longer work) |
| Remove the old fixed invite codes | Admin page: tap "Remove" under "Old invite codes" (deletes that "Settings" row), or clear it yourself |
| Change a link's apps / expiry / uses | "Invites" tab: edit B / C / I (☐), F (expiry) or G (uses allowed); takes effect within 30 seconds |
| Invalidate the admin page address (e.g. it was shared by mistake) | "Settings" tab: change "admin code" (`管理碼`) to a new string (anything, at least 12 characters) |
| Close the admin page | "Settings" tab: clear "admin code" |

- **"Keys" tab**: A name · B warehouse ▾ · C group buy ▾ · D applied for · E applied at (Winnipeg time) ·
  F key fingerprint · G order slips ▾ · H no passkey (end time).
  B = the warehouse's "Stock & log", G = the warehouse's "Order slips" (the admin page shows both under
  "Warehouse"); the columns haven't moved, so an old key book still works.
  B, C and G are drop-downs: blank = no access, `閱讀` = read only, `寫入` = read and write.
  In an older key book these columns were checkboxes: a ticked box counts as write (so nobody suddenly
  loses access), and the server converts them to drop-downs the first time it reads the Sheet (ticked →
  write, unticked → blank); there's nothing to change by hand. The order slips column was added at the
  end (G): blank on older rows = no order slip access; if G's header is blank in an old key book, the
  server writes `落貨` there the first time it reads it.
  Column H (no passkey) was added later too: blank = passkey needed (as before); a time still to come
  (`YYYY-MM-DD HH:mm`, Winnipeg time) = no passkey until then, after which it's needed again automatically.
  A bare date typed in the Sheet (for example `2026-12-31`) = until 00:00 that day. An old ☑ (the first
  version of "no passkey", or ticked by hand) is turned into "30 days from now" the next time the server
  reads it, so it never lasts forever. If H1 is blank the server writes `免 Passkey` there; if H1 already
  holds something of yours, the server treats column H as yours, leaves it alone and doesn't read it as
  "no passkey". If you kept your own notes in column H, move them to column I or later.
  **Don't edit column F**, or the key stops working. Sorting and adding note columns after column I is fine.
- **"Devices" tab**: A name · B approved ☐ · C device (e.g. "iPhone · Safari", for your information) ·
  D registered at · E key fingerprint · F passkey ID · G algorithm · H public key. **Don't edit columns E–H.**
- **"Invites" tab**: A invite code · B warehouse ☐ · C group buy ☐ · D who it's for · E created at ·
  F expires (Winnipeg time; blank = never) · G uses allowed (blank = no limit) · H used · I order slips ☐.
  The admin page writes it, so you normally don't touch it; a link with none of B, C or I ticked, past its
  expiry, or used up becomes a blank page. The order slips column (I) was also added at the end: blank on
  old links = no order slips; if I's header is blank in an old key book, the server writes `落貨` there the
  first time it reads it. If two people open a single-use link in the same second, both may get to
  apply — you still have to approve both.
- **"Settings" tab**: column A is the name, column B the value. Rows are found by the name in column A,
  so they can be reordered, but **don't rename anything in column A**. "admin code" (`管理碼`) is the
  string in the admin page address. Older key books also have "Warehouse invite code" / "Group buy invite
  code" / "Warehouse + group buy invite code" rows: those old links **still work**, and the admin page
  lists them under "Old invite codes", where "Remove" deletes the row (they stop working at once).
- All four tabs are created automatically on first use (your own tabs are left alone), and the admin code
  is generated automatically. An older key book (no "Invites" tab, no admin code) gets them added the
  first time the server reads it.
- Flood protection: new applications / devices are paused when more than 20 people are waiting with
  none of the three permissions approved, more than 30 devices in "Devices" are unapproved, or one person has more than 3
  unapproved devices. Deleting the rows you don't want lifts the pause.

**Passkeys are tied to the domain**: a passkey works only on the address where it was registered. Use one
fixed, official domain (don't mix `xxx.vercel.app` with your own domain, and Vercel preview URLs won't work).
Changing domain = everyone registers their devices again.

**Still a blank page with no text at all** when: `app` / `key` / `invite` / `admin` is empty or wrong, the
key's row was deleted, the invite link was stopped / has expired / is used up, the admin code is wrong or
was cleared, or `invite` or `admin` appears together with other parameters.
The error screen doesn't even have a tab title, just a "dead web page" image, and never says what was wrong.
The page itself is not a public static file: `/` is rewritten to `api/app.js`, which returns the HTML only
after checking the key **and the device** (for someone on "no passkey" that hasn't expired, just the key).
Every Sheet read and write is a POST to `api/sheets.js`, which checks again that the key is approved for
that app and the device (session cookie) is ticked (no device check for an unexpired "no passkey", whose
end time is checked on every call). Each `app` can only touch its own Sheet, and only three kinds of write
are allowed: `updateCells` / `appendCells` / `deleteDimension` (the same as the Artifact version).
The exception is order slips: it may **read** the stock Sheet (for the names), but it can only ever write
to the order slip Sheet; not one cell of the stock Sheet can be written.

**"Read" is enforced on the server, not just by hiding buttons**: for someone with read access,
`api/sheets.js` answers only the read tools (`get_values` / `get_spreadsheet`, plus `batch_get_values` for
order slips); any
`update_spreadsheet` gets a 403 and nothing is written. The app page receives a
`<meta name="app-access">` ([`artifacts/shared/access.ts`](artifacts/shared/access.ts)), shows
"Read only" at the top, and hides every button that writes. Warehouse loses add item, multi-select,
＋ / −, edit quantity, stock in / out, shelf refill / refilled, edit item and edit movement; group buy
loses the "picked up" swipe and the "✎" staff note button (existing staff notes still show); order slips
loses each row's "Edit" button (order qty, notes, received qty and delivery order no. can't be changed).
Search, filters and the movement log still work. Their "My key" page shows
"Read only" or "Can change" for each app. The claude.ai Artifact version isn't affected: there everyone
uses their own Google account, so sharing the Sheet as viewer or editor is what decides read or write.

**Technical details**: passkeys use the browser's built-in WebAuthn (ES256 / RS256), and the server
verifies signatures itself (`api/_passkey.js`, no external library). After login it issues a 30-day
HttpOnly session cookie (one per key), signed with an HMAC derived from the service account's private key;
replacing the service account key means everyone taps Face ID once more.

**App icons**: warehouse is an orange square with shelves and boxes, group buy is a green square with a
ticked shopping bag (matching each app's main colour); the blue clipboard icon of order slips now only
stands for the "Order slips" permission on the request form and admin page (adding to the home screen uses
the warehouse icon); the admin page is indigo with a white key and an amber "+" ("hand someone a key"; not
an app colour, so it can't be mixed up with the apps), and the "My key" page is dark teal with a gold key
and a white tick ("my key, unlocked on this device"). They are used when a page is added to the home
screen, and the shortcut remembers the full link (including `?app=` and the person's own `?key=`, or
`?admin=`). The source is [`artifacts/icons/make-icons.mjs`](artifacts/icons/make-icons.mjs); after
changing it, run `node artifacts/icons/make-icons.mjs` to regenerate `public/icons/` (it needs Playwright,
which is why the PNGs are committed; with Python + Pillow it also shrinks the launch screen PNGs). The
error screen never uses an icon.

**Faster start, no more black screen**:
- iPhone home-screen apps have **launch screens** (`public/icons/splash/`, sizes listed in
  [`api/_splash.js`](api/_splash.js)): a tap shows the icon on the app's own background straight away
  (one each for light and dark mode) instead of a black / white screen while waiting for the server.
  iOS uses an image only if it matches the phone's screen size exactly, so new iPhone models need adding
  to the list and the icons regenerating.
- Both apps' pages show the same icon the moment they arrive (the splash in `artifacts/build.mjs`) and
  swap to the app once the JS has run.
- ZXing for barcode scanning (~430 KB, bigger than the rest of the app) is no longer inside the warehouse
  page: the build writes it separately to `public/vendor/zxing-<hash>.js`, downloaded the first time
  someone scans on a device without a built-in BarcodeDetector (such as an iPhone) and then cached by the
  browser (`vercel.json` sets an immutable cache). The warehouse page went from ~780 KB to ~350 KB. The
  claude.ai Artifact version is still one HTML file with ZXing inside.

**Vercel setup**

1. Import this repo with the repo root as Root Directory (`vercel.json` already sets install / build).
2. Create a new Google Sheet as the **key book** (for example "Key book - Demo Co."), and share it
   **only** with the service account (as editor), never with staff.
3. Environment variables:
   - `GOOGLE_SERVICE_ACCOUNT_JSON` — the whole JSON key of a Google Cloud service account
     (with the Google Sheets API enabled). Or use `GOOGLE_CLIENT_EMAIL` + `GOOGLE_PRIVATE_KEY` separately.
   - `ACCESS_SHEET_ID` — the key book's Sheet ID (the part of the URL between `/d/` and `/edit`).
     Not set = no key works.
   - `NOTIFY_EMAIL` — where to email new applications (new keys) and new device registrations.
   - `RESEND_API_KEY` — sends email through [Resend](https://resend.com) (the free plan is enough).
     Sign up to Resend with **the same address as `NOTIFY_EMAIL`** to use the default sender
     `onboarding@resend.dev`; if you verify your own domain in Resend, you can add `NOTIFY_FROM`
     (for example `Key book <keys@your-domain>`). Without these two, no email is sent but applications
     still go into the key book, and a failed email never blocks an application.
   - The old `STOCK_KEY` / `GROUPBUY_KEY` are no longer used and can be deleted if set.
4. Share the warehouse, group-buy and order slip Google Sheets with the service account's email as **editor**.
   (The order slips section writes to the order slip Sheet and reads the stock Sheet for names; the stock
   Sheet is already shared, so only the order slip Sheet needs adding if it isn't yet.)
5. After deploying, open `https://<your-domain>/?invite=x` once (you'll see the blank page; that's
   expected) — the key book then gets its "Keys", "Devices", "Invites" and "Settings" tabs. Copy the
   admin code from "Settings", open `https://<your-domain>/?admin=<admin-code>`, bookmark it, and make
   invite links there.

**Running locally**

```bash
npm --prefix artifacts ci --legacy-peer-deps
npm run build                                  # → api/_pages.js (not committed)
ACCESS_SHEET_ID=… GOOGLE_SERVICE_ACCOUNT_JSON="$(cat sa.json)" npm run dev   # http://localhost:3000/?admin=…
node artifacts/test/run_wh.mjs                 # warehouse app: Artifact version (build.mjs warehouse first) + web app with every permission mix (stock / log / order slips sections, view / edit)
node artifacts/test/web_e2e.mjs                # fake Google + fake email, Chromium simulating Face ID: key + device gate, warehouse (with order slips, the two permissions separate) and group buy, admin page invite links (uses / expiry / stop / old codes), admin page Approve tab (view / edit, approve / disable / delete devices, delete people, no passkey for 7 / 30 / 90 days, expiry, old ☑ given an end date), new devices, synced passkeys, approve / block
```

## Warehouse Stock (`artifacts/warehouse/`)

One app with three sections: **Stock**, **Stock log** (warehouse Sheet, "Warehouse" permission) and
**Order slips** (order slip Sheet, "Order slips" permission, web app only; see below). Phones get a
bottom tab bar, computers tabs under the title; while items are multi-selected the tab bar makes way for
the bulk action bar. Each section loads the first time it's opened and then keeps its search, filters,
selection and scroll position while you switch around; sections not on screen don't refresh (saving
Google reads) and re-read when you come back. "Reload" at the top re-reads only the section on screen.

**Sheet layout** (the column order is fixed and won't change again):

- Main tab `Sheet1`, 13 columns: A item code (**key**) · B source invoice · C English name · D Chinese name ·
  E pack / size · F barcode · G quantity · H unit · I storage · J low-stock threshold · K notes ·
  L last updated · M shelf status
- `出入記錄` (movement log) tab: ID / date / item ID (stores the item code) / item / change / type / note,
  append only
- `Space 更新狀態` (Space update status) tab: the last version, with a hand-written handover document; see
  the rules below

**Features**

- Item list: two search boxes (left: numeric item code only; right: name / barcode / notes), each item opens
  its own movement history, **barcode scanning** (the Artifact can't open a live camera, so it decodes a
  photo taken or picked), two rows of filters for location × status (combined with AND)
- Locations: frozen 1F / frozen 2F / frozen (undecided) / unclassified (dry goods and fresh are hidden in
  the form and filters, but the data layer still supports them); every view is grouped by storage and
  groups can be collapsed
- Add / edit / delete items; stock in / stock out / set quantity directly (every quantity change appends a
  row to the movement log)
- **Shelf refill** flag and **refilled**: pure status changes that **don't change the quantity**
- **Refilled −1** (only shown when the shelf-refill flag is on): clears the flag, takes one off the stock
  and writes a stock-out row (note `補貨架`, "shelf refill"), all in one write; not possible at 0 stock; with
  between 0 and 1 left (for example 0.5) it takes the rest down to 0, and the button says "Refilled −0.5".
  Multi-select has it too (bottom bar and bulk actions): only the selected items with the flag are
  changed, the others are skipped; fractions go to 0; if any of them is at 0, nothing is written
- **Multi-select** bulk actions: storage location, shelf status, stock in / out, unit, low-stock threshold, delete
- Movement log entries can be edited (quantity, type, note); changing the quantity adjusts the item's
  stock by the difference
- Tapping an item name in the movement log tab opens that item's history (the same popup as the stock tab)
- Each item card has an **"Orders"** button (web app only, with the "Order slips" permission, view is
  enough): it pops up that item's order slip history — which days' slips have it (newest first), the page,
  the order qty, received / not arrived / short, the delivery order no., and "ordered on N days · N in
  total". Matched on the **exact** item code (handwritten lines with no code don't count). Tapping a day
  jumps to that day's slip in the "Order slips" section with the code already in the search box. It shares
  its data with "Search all days" (every day read at once; reopening within 10 minutes doesn't read the
  Sheet again) and is read only
- Low-stock alert: `quantity <= low_stock` (0 counts too)
- **No out-of-stock filter or badge**: every product the shop carries is in the list, and many aren't kept
  in the warehouse and sit at 0, so 0 doesn't mean out of stock; set a low-stock threshold on the items
  that need a reminder

**Rules that must not change**

- Always find the row by **column A, item code**, never by row number or ID; re-read the Sheet before every write.
- An item code is 7 characters, or a temporary code like `TMP-001`; left blank, the next TMP code is
  assigned automatically; any other length isn't saved. Barcodes may repeat.
- A quantity can never go negative (including bulk edits and movement log edits).
- Shelf refill / refilled only change the status in column M; they don't touch the quantity or write to the
  movement log. Quantity changes are a separate stock in / out. The exception is "refilled −1" (single and
  bulk): in the same `batchUpdate` it clears column M, takes 1 off the quantity (or what's left, if under 1)
  and appends an `out` row.
- Bulk writes must be **one `batchUpdate`** (never row by row).
- New items default to storage `unclassified`; 1F / 2F are always decided by a person (automatic
  classification was removed).
- `Space 更新狀態` tab: update **only** the two rows "last updated time" and "total items" (writing column B
  in place). Never overwrite the whole tab or delete rows — the hand-written handover above must stay intact.

## Group Buy Pickup (`artifacts/groupbuy/`)

**Sheet layout**: one tab per week, named after that week's Monday (for example `2026-11-23`); row 1 is a
frozen header:

| A order no. | B name | C customer note | D product | E qty | F unit | G note | H picked up | I picked up at | J staff note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

An order is several consecutive rows with the same order number; **H picked up, I picked up at and J staff
note are only on the first row of each group**. The J header may be blank: the first staff note saved from
the app writes "員工備註" there. If J holds some other header (someone is using J for something else), the
app still works but neither shows nor writes staff notes.

**Features**

- Week picker (new tabs appear automatically; defaults to the newest week, the right-most tab in the
  Sheet) and a picked-up progress bar
- Order cards: name, customer note (in a blue box so it stands out), products and quantities. "Mark as picked up" needs a **swipe right**
  on the slider, "Mark as not picked up" a **swipe left** (the slider starts from the right); they write
  H (and I). Only a swipe past 93% counts; a tap or half swipe writes nothing
- Two search boxes: a narrow one for order numbers only (numeric keypad), a wide one for name / product
- Filters: all / not picked up / picked up, multiple products (OR), tap a customer name to see only their
  orders; all combine, and switching week clears them
- Note filters: "💬 Customer note" shows only orders with a customer note, "✎ Staff note" only orders
  with a staff note (the number beside each = how many); they combine with the other filters
- With products selected, a total of how many are still waiting for pickup is shown (by unit)
- **Staff note**: on each order tap "✎ Add staff note" / "✎ Edit" to write an internal note (for example
  "customer coming later", "called them"); multiple lines, up to 500 characters; clear it and save to
  delete it. Separate from C customer note and G note (which come with the order); writes only column J
- "↻ Load" re-reads the Sheet and shows "Loading…" while it does

**Rules that must not change**

- Re-read the tab before writing, find the group's first row by **order number**, and write only H / I on
  that row — never a remembered row number.
- Ticking "picked up" writes I = Winnipeg time `YYYY-MM-DD HH:mm`; setting it back to not picked up clears I.
- Staff notes work the same way: re-read the tab, find the first row by order number, write only J. If the
  note in the Sheet differs from when you started editing (a colleague just changed it), nothing is
  written and a message shows what they wrote; your text stays in the box, and tapping "Save" again after
  reading it overwrites theirs.
- Winnipeg time is a **fixed UTC−5** (Manitoba stays on daylight time permanently from 2026-11-01).
- Order data lives only in the Sheet; nothing is written locally.

## Order slips (a section of the warehouse app, `artifacts/warehouse/src/orders/`)

**Web app only**: the Claude Artifact version of the warehouse has no "Order slips" section (it reads two
Sheets, which needs the server). It used to be a separate "Order slips" app (`artifacts/orderslip/`) and is
now part of the warehouse app, with the same features and Sheet rules and a redesigned interface. It
originally came from the Muse Space "Order slips" app.

**Sheet layout**: one tab per order day, named by date (for example `2026-12-02`); row 1 is a frozen
header:

| A page | B item code | C Chinese name | D English name | E pack / size | F order qty | G unit | H notes | I received qty | J delivery order no. |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

C / D / E / G are formulas in the Sheet (`IMPORTRANGE` + `VLOOKUP`, looking the code up in the stock Sheet);
the app **neither reads nor writes** them: every read joins the names live from the stock Sheet's `Sheet1`
(A item code · C English name · D Chinese name · E pack / size · H unit), so when an item is added to
stock its name shows up here at once, with nothing to back-fill.

**Features**

- Date picker: ‹ › for the previous / next day, tap the date to pick any day (new tabs appear by
  themselves; defaults to the newest day); grouped by page with a subtotal per page
- Search (code / Chinese name / English name / pack / delivery order no.; not notes or unit) and filter
  chips: all / page N / not in stock / short / not arrived (with counts)
- Totals line: items · total ordered · total received, plus how many are short / not arrived / not in stock
- Each row: code, name, pack, order qty; received qty + delivery order no. chip (not arrived / received /
  short / over); rows not in stock are marked red, and handwritten lines with no code (for example
  `肉卷盒9x9`) are shown as written
- "Edit" changes a row's order qty, notes, received qty and delivery order no., writes them to the order
  slip Sheet and re-reads to verify
- **Search all days** (the "By day / Search all days" switch at the top): type a code, Chinese name,
  English name or delivery order no. to search every date tab at once, grouped by item, listing the days
  it was ordered (newest first), the page, order qty, received / not arrived and delivery order no., with
  "ordered on N days · N in total". Tapping a day jumps to that day's slip with the item's code in the
  search box. Read only, no "Edit". Reads: 1 read of the tab list + 1 `values:batchGet` per 50 days
  (through `batch_get_values` in `api/sheets.js`), never one read per day; typing doesn't read the Sheet
  again — tap "Reload" for the latest. Only date-named tabs (`YYYY-MM-DD`) are searched.
- "Reload" at the top (on the order slips section) re-reads the Sheet, including the stock names and the
  tab list (there's no auto refresh, to save Google reads)

**Rules that must not change**

- Write only the four cells F / H / I / J, never C / D / E / G; never write a single cell of the stock
  Sheet, let alone a stock quantity.
- Re-read the row before writing and check it by **row number + item code**; if the code doesn't match,
  stop.
- A blank received qty = not arrived. On RMD lines (pack contains `RMD`) and Dragon River lines (Chinese
  name contains `龍江` or English name contains `Dragon River`) the order qty is in cases and the received
  qty in KG / packs, different units that are **never compared** (only "not arrived" or "recorded").
- The H notes cell often holds an automatic formula (shows `倉存冇呢隻`, "not in stock", only then): the app
  reads it with `valueRenderOption=FORMULA`; typing replaces it with your note, leaving it empty restores
  the automatic marker, and the formula is never edited as text or overwritten with a blank.
- An item missing from stock never gets a made-up name; the stock Sheet's quantity and storage aren't
  shown (they change all the time — the owner's rule).

## Before changing anything

1. Changing the Sheet's column order (especially warehouse A:M) would make reads and writes hit the wrong
   columns. All three check the header (warehouse A1 must be `貨品編號`, "item code"; order slips A1 / B1
   must be `頁` / `貨品編號`, "page" / "item code"); if the layout is wrong they refuse to write rather
   than write to the wrong place.
2. Never commit private data, tokens or keys from the Sheets to the repo.
