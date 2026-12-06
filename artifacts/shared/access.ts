// Read-only mode (web build only).
//
// The server (api/app.js) tells each page this person's 閱讀／寫入 choice
// from the 鑰匙簿 in <meta> tags. With "read" the page hides every button
// that would write to the Sheet. This is only the UI: api/sheets.js
// refuses the writes themselves.
//
// - 團購 page: <meta name="app-access" content="read|write">
// - 倉庫 page (倉庫 + 落貨 in one app): one tag per app it holds,
//   <meta name="app-access-stock" content="read|write|none"> and
//   <meta name="app-access-orderslip" content="read|write|none">; "none"
//   hides that app's sections altogether.
//
// The claude.ai artifact build is never read-only here — there the viewer's
// own Google account decides (Sheet shared as Viewer vs Editor). 落貨 is
// web only (it reads two Sheets), so the artifact has no 落貨 section.

import type { AppId } from "./sheets";

export type Level = "read" | "write" | null;

function meta(name: string): string | null {
  try {
    return document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? null;
  } catch {
    return null;
  }
}

function initial(): boolean {
  if (!__WEB__) return false;
  return meta("app-access") !== "write";
}

/** True when this person may only look, not change anything (團購 page). */
export const readOnly: boolean = initial();

/** This person's level for one app on this page: "write", "read", or null
 *  when the page doesn't offer that app to them. */
export function levelOf(app: AppId): Level {
  // The portfolio demo has 落貨 too: its sample Sheets are all in this browser.
  if (!__WEB__) return app === "orderslip" && !__DEMO__ ? null : "write";
  const v = meta(`app-access-${app}`);
  return v === "write" ? "write" : v === "read" ? "read" : null;
}
