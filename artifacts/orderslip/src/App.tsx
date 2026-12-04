// 落貨記錄 — one order day at a time from the 落貨單 Sheet.
//
// Direct mode: tabs are order days; each row's 中文名、英文名、包裝/規格
// and 單位 come live from the 倉庫存貨 Sheet (joined by 貨品編號 — see
// ./api.ts), so a row whose code is missing from stock is flagged
// 倉存冇呢隻 with no invented name, and a row with no code at all is a
// handwritten description shown as written. Local state is only the
// in-flight UI: chosen tab, search text, filter, and which row is
// mid-edit. The only write is updateOrderRow, which edits one row's
// 落貨數量 (F), 備註 (H), 實收數量 (I) and 送貨單號 (J) in the 落貨單
// Sheet itself — never the stock Sheet, never the name columns. A
// read-only key hides the 編輯 button entirely; the server refuses
// the write as well, so hiding it is only the second layer.

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, forgetCache, type AllOrders, type OrderData, type OrderItem } from "./api";
import { LangToggle, t, useDocTitle, useLang } from "../../shared/i18n";
import { readOnly } from "../../shared/access";

// No auto refresh: 落貨 changes every few days and every read counts
// against the one service account's Google quota (60 reads / minute,
// shared by every app). Data counts as fresh for STALE_MS — coming back
// to the app after that re-reads once; 重新載入 always re-reads.
const STALE_MS = 10 * 60_000;

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function weekdayLabel(tab: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tab);
  if (!m) return "";
  const [y = 1970, mo = 1, d = 1] = m.slice(1).map(Number);
  const day = new Date(y, mo - 1, d).getDay();
  return t(`星期${WEEKDAYS[day] ?? ""}`, `(${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day] ?? ""})`);
}

function fmtQty(n: number): string {
  const r = Math.round(n * 100) / 100;
  return String(r);
}

function ItemRow({ item, tab }: { item: OrderItem; tab: string }) {
  const hasName = item.name_zh !== "" || item.name_en !== "";
  const isShort = item.receive_status === "short";
  const shortBy =
    item.received_qty_num !== null && item.order_qty_num !== null
      ? item.order_qty_num - item.received_qty_num
      : null;
  // RMD and Dragon River （龍江） goods: the order quantity is a case
  // count （箱） while the received quantity is a weight in KG (RMD)
  // or the actual pack count （包， Dragon River — packs per case
  // vary) — different units, shown side by side and never compared.
  const orderUnit = item.is_rmd || item.is_dragon_river ? "箱" : item.unit;
  const receivedUnit = item.is_rmd
    ? "KG"
    : item.is_dragon_river
      ? "包"
      : item.unit;

  // --- Row editing (writes straight back to the 落貨單 Sheet) ---
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [orderQty, setOrderQty] = useState(item.order_qty);
  const [notes, setNotes] = useState("");
  const [receivedQty, setReceivedQty] = useState(item.received_qty);
  const [deliveryNo, setDeliveryNo] = useState(item.delivery_no);
  const [saveError, setSaveError] = useState<string | null>(null);
  // What the row looked like when editing started: the save checks the
  // live Sheet row still matches it (so a moved / meanwhile-edited row
  // is refused) and writes only the cells that differ from it.
  const [original, setOriginal] = useState<{
    page: string;
    sheet_desc: string;
    order_qty: string;
    notes: string;
    received_qty: string;
    delivery_no: string;
  } | null>(null);
  // Once this row's 備註 has been the automatic formula during this
  // session, emptying the note restores that formula — even if an
  // earlier save in the same session replaced it with static text.
  const [hadFormula, setHadFormula] = useState(item.notes_is_formula);
  useEffect(() => {
    if (item.notes_is_formula) setHadFormula(true);
  }, [item.notes_is_formula]);

  const update = useMutation({
    mutationFn: async () => {
      if (!original) throw new Error(t("請重新撳「編輯」再試。", "Please tap Edit again."));
      return await api.updateOrderRow({
        tab,
        row_number: item.row_number,
        stock_code: item.stock_code,
        original,
        order_qty: orderQty,
        notes,
        notes_restore_formula: hadFormula,
        received_qty: receivedQty,
        delivery_no: deliveryNo,
      });
    },
    onSuccess: () => {
      setEditing(false);
      setSaveError(null);
      void queryClient.invalidateQueries({ queryKey: ["order"] });
    },
    onError: (e) => {
      setSaveError(e instanceof Error ? e.message : String(e));
    },
  });

  const startEdit = () => {
    // A formula 備註 is never shown as editable text: the field starts
    // empty and the auto-marker is explained under the field instead.
    const startNotes = item.notes_is_formula ? "" : item.notes;
    setOriginal({
      page: item.page,
      sheet_desc: item.sheet_desc,
      order_qty: item.order_qty,
      notes: startNotes,
      received_qty: item.received_qty,
      delivery_no: item.delivery_no,
    });
    setOrderQty(item.order_qty);
    setNotes(startNotes);
    setReceivedQty(item.received_qty);
    setDeliveryNo(item.delivery_no);
    setSaveError(null);
    setEditing(true);
  };

  const rid = `row${item.row_number}`;
  const inputCls =
    "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-base text-[var(--text)]";

  if (editing) {
    return (
      <li className="px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          {item.no_code ? (
            <span className="text-[17px] font-semibold tracking-tight text-[var(--text)]">
              {item.name_zh || t("（冇編號）", "(no code)")}
            </span>
          ) : (
            <span className="font-mono text-[17px] font-semibold tracking-tight text-[var(--text)]">
              {item.stock_code || "—"}
            </span>
          )}
          <span className="shrink-0 text-sm text-[var(--dim)]">{t("編輯中", "Editing")}</span>
        </div>
        {!item.no_code && hasName && (
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {item.name_zh}
            {item.name_en ? ` · ${item.name_en}` : ""}
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${rid}-order`}
              className="mb-1 block text-sm font-medium text-[var(--dim)]"
            >
              {t("落貨數量", "Order qty")}
              {orderUnit ? `（${orderUnit}）` : ""}
            </label>
            <input
              id={`${rid}-order`}
              value={orderQty}
              onChange={(e) => setOrderQty(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label
              htmlFor={`${rid}-received`}
              className="mb-1 block text-sm font-medium text-[var(--dim)]"
            >
              {t("實收數量", "Received qty")}
              {receivedUnit ? `（${receivedUnit}）` : ""}
            </label>
            <input
              id={`${rid}-received`}
              value={receivedQty}
              onChange={(e) => setReceivedQty(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="col-span-2">
            <label
              htmlFor={`${rid}-notes`}
              className="mb-1 block text-sm font-medium text-[var(--dim)]"
            >
              {t("備註", "Notes")}
            </label>
            <input
              id={`${rid}-notes`}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={inputCls}
            />
            {hadFormula && (
              <p className="mt-1 text-xs leading-snug text-[var(--dim)]">
                {t(
                  "呢格本身係自動標記（倉存冇呢隻）formula：打字會改成你寫嘅備註，留空會保留／還原返自動標記。",
                  "This cell is an automatic marker (not in stock) formula: typing replaces it with your note; leaving it empty keeps or restores the automatic marker.",
                )}
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label
              htmlFor={`${rid}-delivery`}
              className="mb-1 block text-sm font-medium text-[var(--dim)]"
            >
              {t("送貨單號", "Delivery order no.")}
            </label>
            <input
              id={`${rid}-delivery`}
              value={deliveryNo}
              onChange={(e) => setDeliveryNo(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
        {saveError && (
          <p className="mt-2 text-sm font-medium text-[var(--alert)]">
            {saveError}
          </p>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={update.isPending}
            onClick={() => update.mutate()}
            className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {update.isPending ? t("寫入緊…", "Saving…") : t("儲存", "Save")}
          </button>
          <button
            type="button"
            disabled={update.isPending}
            onClick={() => setEditing(false)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium"
          >
            {t("取消", "Cancel")}
          </button>
        </div>
      </li>
    );
  }

  return (
    <li
      className={`px-4 py-3 ${
        item.not_in_stock || isShort ? "bg-[var(--alert-bg)]/40" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        {item.no_code ? (
          <span className="text-[17px] font-semibold tracking-tight text-[var(--text)]">
            {item.name_zh || t("（冇編號）", "(no code)")}
          </span>
        ) : (
          <span className="font-mono text-[17px] font-semibold tracking-tight text-[var(--text)]">
            {item.stock_code || "—"}
          </span>
        )}
        <span className="shrink-0 text-right">
          <span className="block text-[11px] leading-none text-[var(--dim)]">
            {t("落貨", "Ordered")}
          </span>
          <span className="font-mono text-[22px] font-bold leading-tight text-[var(--accent-ink)]">
            {item.order_qty || "—"}
          </span>
          {orderUnit && (
            <span className="ml-1 text-xs text-[var(--dim)]">{orderUnit}</span>
          )}
        </span>
      </div>

      {item.no_code ? null : hasName ? (
        <div className="mt-1">
          {item.name_zh && (
            <p className="text-base font-medium leading-snug text-[var(--text)]">
              {item.name_zh}
            </p>
          )}
          {item.name_en && (
            <p className="text-sm leading-snug text-[var(--dim)]">
              {item.name_en}
            </p>
          )}
          {item.packing && (
            <p className="text-sm leading-snug text-[var(--dim)]">
              {item.packing}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-1 text-sm text-[var(--dim)]">{t("（倉存表冇呢隻貨，未有名稱）", "(Not in the stock Sheet — no name yet)")}</p>
      )}

      {/* Received quantity + delivery order number (Sheet I / J). */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        {item.receive_status === "pending" ? (
          <>
            <span className="inline-flex items-center rounded-md border border-dashed border-[var(--dim)] px-2 py-1 font-medium text-[var(--dim)]">
              {t("未到貨", "Not arrived")}
            </span>
            {item.delivery_no && (
              <span className="inline-flex items-center rounded-md border border-[var(--border)] px-2 py-1 text-[var(--text)]">
                {t("送貨單", "DO")}{" "}
                <span className="ml-1 font-mono font-medium">
                  {item.delivery_no}
                </span>
              </span>
            )}
          </>
        ) : (
          <>
            <span
              className={`inline-flex items-center rounded-md px-2 py-1 ${
                isShort
                  ? "bg-[var(--alert)] font-medium text-white"
                  : "border border-[var(--border)] text-[var(--text)]"
              }`}
            >
              {t("實收", "Received")}{" "}
              <span className="ml-1 font-mono font-semibold">
                {item.received_qty}
              </span>
              {receivedUnit && <span className="ml-1">{receivedUnit}</span>}
              {isShort && (
                <span className="ml-1.5 font-medium">
                  {t("送少咗", "Short by")}
                  {shortBy !== null ? ` ${fmtQty(shortBy)}` : ""}
                </span>
              )}
              {item.receive_status === "over" && (
                <span className="ml-1.5 text-[var(--dim)]">{t("（送多咗）", "(over)")}</span>
              )}
            </span>
            {item.delivery_no && (
              <span className="inline-flex items-center rounded-md border border-[var(--border)] px-2 py-1 text-[var(--text)]">
                {t("送貨單", "DO")}{" "}
                <span className="ml-1 font-mono font-medium">
                  {item.delivery_no}
                </span>
              </span>
            )}
          </>
        )}
      </div>

      {(item.not_in_stock || item.notes) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {/* Both can apply: a not-in-stock row may carry a typed note too. */}
          {item.not_in_stock && (
            <span className="inline-flex items-center rounded-md bg-[var(--alert)] px-2 py-1 font-medium text-white">
              {t("倉存冇呢隻", "Not in stock")}
            </span>
          )}
          {item.notes && (
            <span className="inline-flex items-center rounded-md border border-[var(--border)] px-2 py-1 text-[var(--text)]">
              {item.notes}
            </span>
          )}
        </div>
      )}

      {readOnly ? null : (
        <div className="mt-2.5">
          <button
            type="button"
            onClick={startEdit}
            aria-label={t(
              `編輯 ${item.no_code ? item.name_zh || "冇編號行" : item.stock_code}`,
              `Edit ${item.no_code ? item.name_zh || "no-code row" : item.stock_code}`,
            )}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm font-medium text-[var(--text)]"
          >
            {t("編輯", "Edit")}
          </button>
        </div>
      )}
    </li>
  );
}

// --- 全部日子搵貨 --------------------------------------------------------------
// Every order day at once (api.getAllOrders, one batched read), searched
// in the page: the matches are grouped by item, each listing the days it
// was ordered, newest first. Tapping a day opens that day's order with
// the item's code in the search box. Read only — no edit button here.

const MAX_GROUPS = 60;

type DayHit = { tab: string; item: OrderItem };
type ItemGroup = { key: string; first: OrderItem; hits: DayHit[] };

function groupKey(it: OrderItem): string {
  return it.no_code ? `desc:${it.name_zh}` : `code:${it.stock_code}`;
}

function StatusChip({ item }: { item: OrderItem }) {
  const receivedUnit = item.is_rmd ? "KG" : item.is_dragon_river ? "包" : item.unit;
  if (item.receive_status === "pending") {
    return (
      <span className="inline-flex items-center rounded-md border border-dashed border-[var(--dim)] px-1.5 py-0.5 text-xs font-medium text-[var(--dim)]">
        {t("未到貨", "Not arrived")}
      </span>
    );
  }
  const short = item.receive_status === "short";
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-xs ${
        short ? "bg-[var(--alert)] font-medium text-white" : "border border-[var(--border)] text-[var(--text)]"
      }`}
    >
      {t("實收", "Rcvd")} <span className="ml-1 font-mono font-semibold">{item.received_qty}</span>
      {receivedUnit && <span className="ml-1">{receivedUnit}</span>}
      {short && <span className="ml-1">{t("送少咗", "short")}</span>}
    </span>
  );
}

function GlobalSearch({
  data,
  query,
  onOpenDay,
}: {
  data: AllOrders;
  query: string;
  onOpenDay: (tab: string, q: string) => void;
}) {
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [] as ItemGroup[];
    const map = new Map<string, ItemGroup>();
    for (const hit of data.rows) {
      const it = hit.item;
      const hay = `${it.stock_code} ${it.name_zh} ${it.name_en} ${it.packing} ${it.delivery_no}`.toLowerCase();
      if (!hay.includes(q)) continue;
      const k = groupKey(it);
      const g = map.get(k);
      if (g) g.hits.push(hit);
      else map.set(k, { key: k, first: it, hits: [hit] });
    }
    // rows come newest day first (tabs sorted), so hits[0] is the latest;
    // groups sorted by their latest day, then by code.
    return [...map.values()].sort((a, b) => {
      const ta = a.hits[0]?.tab ?? "";
      const tb = b.hits[0]?.tab ?? "";
      if (ta !== tb) return ta < tb ? 1 : -1;
      return a.key < b.key ? -1 : 1;
    });
  }, [data, query]);

  if (!query.trim()) {
    return (
      <p className="py-12 text-center text-sm text-[var(--dim)]">
        {t(
          `打貨品編號、中文名、英文名或者送貨單號，搵返邊日落過（已讀 ${data.days} 日）。`,
          `Type a code, Chinese / English name or DO number to see which days it was ordered (${data.days} days loaded).`,
        )}
      </p>
    );
  }
  if (groups.length === 0) {
    return (
      <p className="py-12 text-center text-sm text-[var(--dim)]">
        {t(`${data.days} 日入面都冇落過呢隻貨。`, `Not ordered on any of the ${data.days} days.`)}
      </p>
    );
  }
  const totalHits = groups.reduce((n, g) => n + g.hits.length, 0);
  return (
    <>
      <p className="pb-2 text-sm text-[var(--dim)]">
        {t(
          `${groups.length} 樣貨 · 共落過 ${totalHits} 次（${data.days} 日入面）`,
          `${groups.length} items · ordered ${totalHits} times (across ${data.days} days)`,
        )}
        {groups.length > MAX_GROUPS &&
          t(`，淨係顯示頭 ${MAX_GROUPS} 樣，打多啲字收窄`, `; showing the first ${MAX_GROUPS} — type more to narrow it`)}
      </p>
      {groups.slice(0, MAX_GROUPS).map((g) => {
        const it = g.first;
        const orderUnit = it.is_rmd || it.is_dragon_river ? "箱" : it.unit;
        const days = new Set(g.hits.map((h) => h.tab)).size;
        const total = g.hits.reduce((s, h) => s + (h.item.order_qty_num ?? 0), 0);
        return (
          <section key={g.key} className="mb-4 rounded-lg bg-[var(--surface)]" data-testid="global-group">
            <div className="border-b border-[var(--border)] px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <span className={`text-[17px] font-semibold tracking-tight ${it.no_code ? "" : "font-mono"}`}>
                  {it.no_code ? it.name_zh || t("（冇編號）", "(no code)") : it.stock_code}
                </span>
                <span className="shrink-0 text-right text-sm text-[var(--dim)]">
                  {t(`${days} 日落過`, `ordered on ${days} day${days === 1 ? "" : "s"}`)}
                  {total > 0 && (
                    <>
                      {" · "}
                      {t("合共", "total")}{" "}
                      <span className="font-mono font-semibold text-[var(--accent-ink)]">{fmtQty(total)}</span>
                      {orderUnit ? ` ${orderUnit}` : ""}
                    </>
                  )}
                </span>
              </div>
              {!it.no_code &&
                (it.name_zh || it.name_en ? (
                  <p className="mt-0.5 text-sm leading-snug text-[var(--dim)]">
                    <span className="text-base font-medium text-[var(--text)]">{it.name_zh}</span>
                    {it.name_zh && it.name_en ? " · " : ""}
                    {it.name_en}
                    {it.packing ? ` · ${it.packing}` : ""}
                  </p>
                ) : (
                  <p className="mt-0.5 text-sm text-[var(--alert)]">{t("倉存冇呢隻", "Not in stock")}</p>
                ))}
            </div>
            <ul className="divide-y divide-[var(--border)]">
              {g.hits.map((h) => (
                <li key={`${h.tab}-${h.item.row_number}`}>
                  <button
                    type="button"
                    onClick={() => onOpenDay(h.tab, h.item.no_code ? h.item.name_zh : h.item.stock_code)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left"
                  >
                    <span className="font-mono text-base font-semibold text-[var(--text)]">{h.tab}</span>
                    <span className="text-sm text-[var(--dim)]">{weekdayLabel(h.tab)}</span>
                    {h.item.page && (
                      <span className="text-sm text-[var(--dim)]">{t(`第 ${h.item.page} 頁`, `p. ${h.item.page}`)}</span>
                    )}
                    <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
                      <span className="text-sm">
                        {t("落", "Ord")}{" "}
                        <span className="font-mono font-bold text-[var(--accent-ink)]">{h.item.order_qty || "—"}</span>
                        {orderUnit && <span className="ml-0.5 text-xs text-[var(--dim)]">{orderUnit}</span>}
                      </span>
                      <StatusChip item={h.item} />
                      {h.item.delivery_no && (
                        <span className="inline-flex items-center rounded-md border border-[var(--border)] px-1.5 py-0.5 text-xs">
                          {t("送貨單", "DO")} <span className="ml-1 font-mono">{h.item.delivery_no}</span>
                        </span>
                      )}
                      <span aria-hidden="true" className="text-[var(--dim)]">›</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

export function App() {
  useLang();
  useDocTitle("落貨記錄", "Order Slips");
  const queryClient = useQueryClient();
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<string>("all");
  // "day" = one order day (the original view); "all" = 全部日子搵貨.
  const [mode, setMode] = useState<"day" | "all">("day");
  const [globalSearch, setGlobalSearch] = useState("");

  const tabsQuery = useQuery({
    queryKey: ["order-tabs"],
    queryFn: () => api.listOrderTabs(),
    staleTime: STALE_MS,
  });

  const activeTab = selectedTab ?? tabsQuery.data?.default_tab ?? "";

  const orderQuery = useQuery({
    queryKey: ["order", activeTab],
    queryFn: () => api.getOrder({ tab: activeTab }),
    enabled: activeTab !== "",
    staleTime: STALE_MS,
  });

  // Only read once 全部日子搵貨 is opened (it reads every day's tab).
  const allQuery = useQuery({
    queryKey: ["all-orders"],
    queryFn: () => api.getAllOrders(),
    enabled: mode === "all",
    staleTime: STALE_MS,
  });

  const openDay = (tab: string, q: string) => {
    setSelectedTab(tab);
    setFilter("all");
    setSearch(q);
    setMode("day");
    window.scrollTo(0, 0);
  };

  const pages = useMemo(() => {
    const seen: string[] = [];
    for (const it of orderQuery.data?.items ?? []) {
      if (it.page && !seen.includes(it.page)) seen.push(it.page);
    }
    return seen;
  }, [orderQuery.data]);

  const visible = useMemo(() => {
    const items = orderQuery.data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (filter === "missing" && !it.not_in_stock) return false;
      if (filter === "short" && it.receive_status !== "short") return false;
      if (filter === "pending" && it.receive_status !== "pending")
        return false;
      if (filter.startsWith("page:") && it.page !== filter.slice(5))
        return false;
      if (q) {
        const hay =
          `${it.stock_code} ${it.name_zh} ${it.name_en} ${it.packing} ${it.delivery_no}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orderQuery.data, search, filter]);

  const grouped = useMemo(() => {
    const out: Array<{ page: string; items: OrderItem[] }> = [];
    for (const it of visible) {
      const g = out.find((x) => x.page === it.page);
      if (g) g.items.push(it);
      else out.push({ page: it.page, items: [it] });
    }
    return out;
  }, [visible]);

  const isFiltering = search.trim() !== "" || filter !== "all";
  const data: OrderData | undefined = orderQuery.data;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto w-full max-w-3xl px-4 pb-10">
        {/* Date heading — the content itself: which day's order this is. */}
        <header className="pb-3 pt-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className={`text-3xl font-bold tracking-tight ${mode === "day" ? "font-mono" : ""}`}>
              {mode === "all" ? t("全部日子搵貨", "Search all days") : activeTab || t("落貨單", "Order Slip")}
            </h1>
            {mode === "day" && activeTab && (
              <span className="text-lg text-[var(--dim)]">
                {weekdayLabel(activeTab)}
              </span>
            )}
            {readOnly && (
              <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-medium text-[var(--dim)]">
                {t("只可閱讀", "View only")}
              </span>
            )}
            <span className="ml-auto inline-flex items-center gap-2">
              {/* Reload sits by the language switch: with no auto refresh
                  it's the way to get the latest Sheet (drops the caches). */}
              <button
                type="button"
                onClick={() => {
                  forgetCache();
                  void queryClient.invalidateQueries();
                }}
                disabled={tabsQuery.isFetching || orderQuery.isFetching || allQuery.isFetching}
                aria-label={t("重新載入", "Reload")}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold leading-none text-[var(--dim)] disabled:opacity-60"
              >
                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
                  className={tabsQuery.isFetching || orderQuery.isFetching || allQuery.isFetching ? "animate-spin" : ""}>
                  <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                  <path d="M13.5 2.5v3h-3" />
                </svg>
                {t("重新載入", "Reload")}
              </button>
              <LangToggle />
            </span>
          </div>
          {mode === "day" && data && (
            <p className="mt-2 text-sm text-[var(--dim)]">
              {t("共", "Total")}{" "}
              <span className="font-mono font-semibold text-[var(--text)]">
                {data.item_count}
              </span>{" "}
              {t("樣 · 落貨總數", "items · ordered")}{" "}
              <span className="font-mono font-semibold text-[var(--accent-ink)]">
                {fmtQty(data.total_qty)}
              </span>{" "}
              {t("· 實收總數", "· received")}{" "}
              <span className="font-mono font-semibold text-[var(--text)]">
                {fmtQty(data.received_total_qty)}
              </span>
              {data.short_count > 0 && (
                <>
                  {" "}·{" "}
                  <span className="font-medium text-[var(--alert)]">
                    {data.short_count} {t("樣送少咗", "short")}
                  </span>
                </>
              )}
              {data.pending_count > 0 && (
                <>
                  {" "}·{" "}
                  <span className="font-medium text-[var(--dim)]">
                    {data.pending_count} {t("樣未到貨", "not arrived")}
                  </span>
                </>
              )}
              {data.not_in_stock_count > 0 && (
                <>
                  {" "}·{" "}
                  <span className="font-medium text-[var(--alert)]">
                    {data.not_in_stock_count} {t("樣倉存冇", "not in stock")}
                  </span>
                </>
              )}
            </p>
          )}
        </header>

        {/* View switch: one day ↔ search every day. */}
        <div className="pb-3">
          <div
            role="tablist"
            aria-label={t("睇法", "View")}
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5"
          >
            {(
              [
                ["day", t("按日睇", "By day")],
                ["all", t("全部日子搵貨", "Search all days")],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 text-sm ${
                  mode === m ? "bg-[var(--text)] font-medium text-[var(--bg)]" : "text-[var(--text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {mode === "all" ? (
          <>
            <div className="pb-3">
              <input
                type="search"
                autoFocus
                aria-label={t("全部日子搵貨", "Search all days")}
                placeholder={t("搵編號 / 中文名 / 英文名 / 送貨單號（全部日子）", "Code / Chinese / English name / DO no. (all days)")}
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] placeholder:text-[var(--dim)]"
              />
            </div>
            {allQuery.isPending ? (
              <p className="py-12 text-center text-sm text-[var(--dim)]">
                {t("讀緊全部日子…", "Reading every day…")}
              </p>
            ) : allQuery.error ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center">
                <p className="text-base font-medium">{t("連唔到 Google Sheet", "Can't reach the Google Sheet")}</p>
                <p className="mx-auto mt-2 max-w-md text-sm text-[var(--dim)]">{String(allQuery.error.message)}</p>
                <button
                  type="button"
                  onClick={() => {
                    forgetCache();
                    void allQuery.refetch();
                  }}
                  className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white"
                >
                  {t("再試一次", "Try again")}
                </button>
              </div>
            ) : allQuery.data ? (
              <>
                {allQuery.data.skipped.length > 0 && (
                  <p className="pb-2 text-xs text-[var(--alert)]">
                    {t(
                      `呢幾日 tab 嘅表頭唔啱，冇搵入面：${allQuery.data.skipped.join("、")}`,
                      `These day tabs have a wrong header and were not searched: ${allQuery.data.skipped.join(", ")}`,
                    )}
                  </p>
                )}
                <GlobalSearch data={allQuery.data} query={globalSearch} onOpenDay={openDay} />
              </>
            ) : null}
          </>
        ) : (
        <>
        {/* Date picker — a dropdown, so the screen stays tidy as more
            order days are added to the Sheet. */}
        {tabsQuery.data && tabsQuery.data.tabs.length > 0 && (
          <div className="pb-3">
            <label
              htmlFor="order-date"
              className="mb-1 block text-sm font-medium text-[var(--dim)]"
            >
              {t("揀日期", "Choose a date")}
            </label>
            <select
              id="order-date"
              value={activeTab}
              onChange={(e) => {
                setSelectedTab(e.target.value);
                setFilter("all");
              }}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-base text-[var(--text)] sm:w-auto sm:min-w-56"
            >
              {tabsQuery.data.tabs.map((t) => (
                <option key={t.title} value={t.title}>
                  {t.is_date
                    ? `${t.title}（${weekdayLabel(t.title)}）`
                    : t.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Search + filters */}
        <div className="pb-3">
          <input
            type="search"
            aria-label={t("搜尋貨品編號、名稱或送貨單號", "Search by code, name or delivery order number")}
            placeholder={t("搜尋編號 / 中文名 / 英文名 / 送貨單號", "Search code / Chinese name / English name / DO no.")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] placeholder:text-[var(--dim)]"
          />
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("篩選", "Filter")}>
            <button
              type="button"
              onClick={() => setFilter("all")}
              aria-pressed={filter === "all"}
              className={`rounded-full border px-3 py-1.5 text-sm ${
                filter === "all"
                  ? "border-[var(--text)] bg-[var(--text)] font-medium text-[var(--bg)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              {t("全部", "All")}
            </button>
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setFilter(`page:${p}`)}
                aria-pressed={filter === `page:${p}`}
                className={`rounded-full border px-3 py-1.5 text-sm ${
                  filter === `page:${p}`
                    ? "border-[var(--text)] bg-[var(--text)] font-medium text-[var(--bg)]"
                    : "border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                {t(`第 ${p} 頁`, `Page ${p}`)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setFilter("missing")}
              aria-pressed={filter === "missing"}
              className={`rounded-full border px-3 py-1.5 text-sm ${
                filter === "missing"
                  ? "border-[var(--alert)] bg-[var(--alert)] font-medium text-white"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--alert)]"
              }`}
            >
              {t("倉存冇呢隻", "Not in stock")}
            </button>
            <button
              type="button"
              onClick={() => setFilter("short")}
              aria-pressed={filter === "short"}
              className={`rounded-full border px-3 py-1.5 text-sm ${
                filter === "short"
                  ? "border-[var(--alert)] bg-[var(--alert)] font-medium text-white"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--alert)]"
              }`}
            >
              {t("送少咗", "Short")}
            </button>
            <button
              type="button"
              onClick={() => setFilter("pending")}
              aria-pressed={filter === "pending"}
              className={`rounded-full border px-3 py-1.5 text-sm ${
                filter === "pending"
                  ? "border-[var(--text)] bg-[var(--text)] font-medium text-[var(--bg)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              {t("未到貨", "Not arrived")}
            </button>
          </div>
        </div>

        {/* Body states */}
        {tabsQuery.isPending || orderQuery.isPending ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            {t("讀緊 Google Sheet…", "Reading the Google Sheet…")}
          </p>
        ) : tabsQuery.error || orderQuery.error ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center">
            <p className="text-base font-medium">{t("連唔到 Google Sheet", "Can't reach the Google Sheet")}</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-[var(--dim)]">
              {String(
                (orderQuery.error ?? tabsQuery.error)?.message ??
                  t("讀取失敗，請再試。", "Couldn't read it — please try again."),
              )}
            </p>
            <button
              type="button"
              onClick={() => {
                forgetCache();
                void queryClient.invalidateQueries();
              }}
              className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white"
            >
              {t("再試一次", "Try again")}
            </button>
          </div>
        ) : data && data.items.length === 0 ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            {t("呢日張單冇任何行。", "This day's order has no rows.")}
          </p>
        ) : visible.length === 0 ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            {t("冇符合搜尋／篩選嘅貨。", "Nothing matches the search / filter.")}
          </p>
        ) : (
          <>
            {isFiltering && (
              <p className="pb-2 text-sm text-[var(--dim)]">
                {t(`顯示 ${visible.length} / ${data?.item_count ?? 0} 樣`, `Showing ${visible.length} / ${data?.item_count ?? 0} items`)}
              </p>
            )}
            {grouped.map((g) => (
              <section key={g.page || "page"} className="mb-5">
                <div className="flex items-baseline justify-between border-b-2 border-[var(--text)] pb-1">
                  <h2 className="text-sm font-semibold tracking-wide">
                    {t(`第 ${g.page || "—"} 頁`, `Page ${g.page || "—"}`)}
                  </h2>
                  <span className="font-mono text-xs text-[var(--dim)]">
                    {g.items.length} {t("樣 · 落貨", "items · ordered")}{" "}
                    {fmtQty(
                      g.items.reduce((s, it) => s + (it.order_qty_num ?? 0), 0),
                    )}{" "}
                    · {t("實收", "received")}{" "}
                    {fmtQty(
                      g.items.reduce(
                        (s, it) => s + (it.received_qty_num ?? 0),
                        0,
                      ),
                    )}
                  </span>
                </div>
                <ul className="divide-y divide-[var(--border)] rounded-b-lg bg-[var(--surface)]">
                  {g.items.map((it) => (
                    <ItemRow key={it.row_number} item={it} tab={activeTab} />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
        </>
        )}

      </main>
    </div>
  );
}
