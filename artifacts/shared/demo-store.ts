// In-browser stand-in for Google Sheets, used only by the portfolio demo
// build (`__DEMO__`). It answers the same three tools the real connector
// does — get_values, get_spreadsheet, update_spreadsheet — with the same
// answer shapes, so every read/write path in the apps runs for real, just
// against sample data kept in this browser's localStorage instead of a
// Google Sheet. Nothing leaves the device.
//
// Formula cells (written as formulaValue, or seeded in a tab's `fx`) read
// back as their formula text with valueRenderOption FORMULA, like Google.
// Their shown value is computed for the one formula the apps use: the
// 落貨單 備註 marker, 倉存冇呢隻 while the row's code is missing from the
// stock Sheet; any other formula shows "".

import { demoSeed, type DemoSpreadsheet, type DemoTab } from "./demo-data";

const STORAGE_KEY = "demo-sheets-v3";
const LATENCY_MS = 120;

let db: Record<string, DemoSpreadsheet> | null = null;

function load(): Record<string, DemoSpreadsheet> {
  if (db) return db;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) db = JSON.parse(raw);
  } catch {
    // storage blocked or corrupt: start from the seed
  }
  if (!db) db = demoSeed();
  return db;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // storage blocked (private mode): the demo still works for this visit
  }
}

/** Puts the sample data back the way it started. */
export function resetDemoData() {
  db = demoSeed();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

class ToolError extends Error {
  code = "tool_error";
}

function sheet(id: string): DemoSpreadsheet {
  const s = load()[id];
  if (!s) throw new ToolError(`Requested entity was not found: ${id}`);
  return s;
}

const colNum = (s: string) => s.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);

function parseRange(r: string) {
  const m = r.match(/^'?((?:[^']|'')+)'?!([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
  if (!m) throw new ToolError("Unable to parse range: " + r);
  return { tab: m[1].replace(/''/g, "'"), c1: colNum(m[2]) - 1, r1: +m[3] - 1, c2: colNum(m[4]) - 1, r2: +m[5] - 1 };
}

function setCell(g: string[][], r: number, c: number, v: string) {
  while (g.length <= r) g.push([]);
  const row = g[r];
  while (row.length <= c) row.push("");
  row[c] = v;
}

/** The shown value of a formula cell (see the note at the top). */
function formulaValue(f: string, t: DemoTab): string {
  const lookup = f.match(/^=IF\(\$B(\d+)="".*IMPORTRANGE\("([^"]+)","Sheet1!/);
  if (!lookup || !f.includes("倉存冇呢隻")) return "";
  const code = (t.grid[+lookup[1] - 1]?.[1] ?? "").trim();
  if (!code) return "";
  const stock = load()[lookup[2]]?.tabs.find((x) => x.title === "Sheet1");
  if (!stock) return "#REF!";
  return stock.grid.some((r, i) => i > 0 && (r[0] ?? "").trim() === code) ? "" : "倉存冇呢隻";
}

/** Shifts formula keys after rows [start, end) were deleted. */
function dropFxRows(t: DemoTab, start: number, end: number) {
  if (!t.fx) return;
  const next: Record<string, string> = {};
  for (const [k, f] of Object.entries(t.fx)) {
    const [r, c] = k.split(",").map(Number);
    if (r < start) next[k] = f;
    else if (r >= end) next[`${r - (end - start)},${c}`] = f;
  }
  t.fx = next;
}

function cellValue(cd: any): string {
  const u = cd?.userEnteredValue;
  if (!u) return "";
  if ("numberValue" in u) return String(u.numberValue);
  if ("boolValue" in u) return u.boolValue ? "TRUE" : "FALSE";
  return u.stringValue ?? "";
}

const tools: Record<string, (input: any) => unknown> = {
  get_values({ spreadsheetId, range, valueRenderOption }) {
    const p = parseRange(range);
    const t = sheet(spreadsheetId).tabs.find((x) => x.title === p.tab);
    if (!t) throw new ToolError("Unable to parse range: " + range);
    const shown = (v: string, r: number, c: number) => {
      const f = t.fx?.[`${r},${c}`];
      if (f === undefined) return v;
      return valueRenderOption === "FORMULA" ? f : formulaValue(f, t);
    };
    const rows = t.grid
      .slice(p.r1, p.r2 + 1)
      .map((r, i) => r.slice(p.c1, p.c2 + 1).map((v, j) => shown(v, p.r1 + i, p.c1 + j)))
      .map((r) => {
        while (r.length && r[r.length - 1] === "") r.pop();
        return r;
      });
    while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
    return { range, values: rows };
  },

  get_spreadsheet({ spreadsheetId }) {
    return {
      sheets: sheet(spreadsheetId).tabs.map((t) => ({ properties: { sheetId: t.sheetId, title: t.title } })),
    };
  },

  update_spreadsheet({ spreadsheetId, requests }) {
    const s = sheet(spreadsheetId);
    const byId = (id: number) => {
      const t = s.tabs.find((x) => x.sheetId === id);
      if (!t) throw new ToolError(`No grid with id: ${id}`);
      return t;
    };
    // Apply to a copy so a bad request leaves the data untouched (batchUpdate is atomic).
    const before = JSON.stringify(s);
    try {
      for (const rq of requests as any[]) {
        if (rq.updateCells) {
          const { start, rows } = rq.updateCells;
          const t = byId(start.sheetId);
          rows.forEach((row: any, i: number) =>
            (row.values ?? []).forEach((cd: any, j: number) => {
              const r = start.rowIndex + i;
              const c = start.columnIndex + j;
              const f = cd?.userEnteredValue?.formulaValue;
              if (typeof f === "string") {
                (t.fx ??= {})[`${r},${c}`] = f;
                setCell(t.grid, r, c, "");
              } else {
                if (t.fx) delete t.fx[`${r},${c}`];
                setCell(t.grid, r, c, cellValue(cd));
              }
            }),
          );
        } else if (rq.appendCells) {
          const t = byId(rq.appendCells.sheetId);
          let last = t.grid.length;
          while (last > 0 && t.grid[last - 1].every((x) => x === "")) last--;
          t.grid.length = last;
          for (const row of rq.appendCells.rows) t.grid.push((row.values ?? []).map(cellValue));
        } else if (rq.deleteDimension) {
          const { sheetId, startIndex, endIndex } = rq.deleteDimension.range;
          const t = byId(sheetId);
          t.grid.splice(startIndex, endIndex - startIndex);
          dropFxRows(t, startIndex, endIndex);
        } else if (rq.addSheet) {
          const { sheetId, title } = rq.addSheet.properties;
          s.tabs.push({ sheetId, title, grid: [] });
        } else {
          throw new ToolError("Unsupported request: " + Object.keys(rq).join(", "));
        }
      }
    } catch (e) {
      Object.assign(s, JSON.parse(before));
      throw e;
    }
    save();
    return { spreadsheetId, replies: requests.map(() => ({})) };
  },
};

/** Runs one Sheets tool against the demo data. */
export async function demoCall(tool: string, input: unknown): Promise<any> {
  await new Promise((r) => setTimeout(r, LATENCY_MS));
  const fn = tools[tool];
  if (!fn) throw new ToolError("Unknown tool: " + tool);
  // Hand back a deep copy, like a real network answer.
  return JSON.parse(JSON.stringify(fn(input)));
}
