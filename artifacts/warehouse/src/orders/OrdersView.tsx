// 落貨 section of the merged 倉庫 app — one order day at a time from the
// 落貨單 Sheet (was the separate 落貨記錄 app).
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
// read-only (落貨 閱讀) key hides the 編輯 button entirely; the server
// refuses the write as well, so hiding it is only the second layer.
// Every call goes under the 落貨 permission, separate from 倉庫's.

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, forgetCache, type AllOrders, type OrderData, type OrderItem } from "./api";
import { t } from "../../../shared/i18n";
import { levelOf } from "../../../shared/access";

/** 閱讀 for 落貨 (fixed for the life of the page). */
const readOnly = levelOf("orderslip") !== "write";

/** The queries this section owns (the header's 重新載入 re-reads these,
 *  after api.forgetCache()). */
export const ORDER_QUERY_KEYS = ["order-tabs", "order", "all-orders"] as const;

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
    "w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-base text-[var(--text)]";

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
          <p className="mt-2 text-sm font-medium text-[var(--bad)]">
            {saveError}
          </p>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={update.isPending}
            onClick={() => update.mutate()}
            className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-60"
          >
            {update.isPending ? t("寫入緊…", "Saving…") : t("儲存", "Save")}
          </button>
          <button
            type="button"
            disabled={update.isPending}
            onClick={() => setEditing(false)}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium"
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
        item.not_in_stock || isShort ? "bg-[var(--bad-bg)]" : ""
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
          <span className="font-mono text-[22px] font-bold leading-tight text-[var(--accent-text)]">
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
                  ? "bg-[var(--bad)] font-medium text-[var(--bad-ink)]"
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
            <span className="inline-flex items-center rounded-md bg-[var(--bad)] px-2 py-1 font-medium text-[var(--bad-ink)]">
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
            className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)]"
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
        short ? "bg-[var(--bad)] font-medium text-[var(--bad-ink)]" : "border border-[var(--border)] text-[var(--text)]"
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
          <section key={g.key} className="mb-3 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]" data-testid="global-group">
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
                      <span className="font-mono font-semibold text-[var(--accent-text)]">{fmtQty(total)}</span>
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
                  <p className="mt-0.5 text-sm text-[var(--bad)]">{t("倉存冇呢隻", "Not in stock")}</p>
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
                        <span className="font-mono font-bold text-[var(--accent-text)]">{h.item.order_qty || "—"}</span>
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

/** Every order day at once — shared by 全部日子搵貨 and the 落貨 button on
 *  the 存貨 item cards, so opening one after the other doesn't re-read. */
export function allOrdersQuery() {
  return {
    queryKey: ["all-orders"],
    queryFn: () => api.getAllOrders(),
    staleTime: STALE_MS,
  } as const;
}

/**
 * One stock item's order history, for the 落貨 button on a 存貨 item card:
 * every order day that lists this exact 貨品編號 (handwritten no-code rows
 * never match), newest first. Same data as 全部日子搵貨 (one batched
 * read of every day, cached), read only. Tapping a day calls onOpenDay so
 * the app can open that day in the 落貨 section.
 */
export function ItemOrders({ code, onOpenDay }: { code: string; onOpenDay: (tab: string) => void }) {
  const query = useQuery(allOrdersQuery());
  const hits = useMemo(
    () => (query.data?.rows ?? []).filter((h) => !h.item.no_code && h.item.stock_code === code),
    [query.data, code],
  );
  if (query.isPending) {
    return (
      <p className="py-8 text-center text-[var(--dim)]">
        {t("載入緊落貨記錄（讀緊全部日子）…", "Loading order slips (reading every day)…")}
      </p>
    );
  }
  if (query.error) {
    return <ReadError message={query.error instanceof Error ? query.error.message : String(query.error)} onRetry={() => void query.refetch()} />;
  }
  const data = query.data;
  if (hits.length === 0) {
    return (
      <p className="py-8 text-center text-[var(--dim)]">
        {t(`${data.days} 日嘅落貨單入面都冇呢隻貨。`, `Not on any of the ${data.days} days' order slips.`)}
      </p>
    );
  }
  const first = hits[0].item;
  const orderUnit = first.is_rmd || first.is_dragon_river ? "箱" : first.unit;
  const days = new Set(hits.map((h) => h.tab)).size;
  const total = hits.reduce((n, h) => n + (h.item.order_qty_num ?? 0), 0);
  const pending = hits.filter((h) => h.item.receive_status === "pending").length;
  const short = hits.filter((h) => h.item.receive_status === "short").length;
  return (
    <div data-testid="item-orders">
      <p className="text-sm">
        {t(`${days} 日落過`, `Ordered on ${days} day${days === 1 ? "" : "s"}`)}
        {total > 0 && (
          <>
            {" · "}
            {t("合共", "total")} <span className="font-mono font-semibold text-[var(--accent-text)]">{fmtQty(total)}</span>
            {orderUnit ? ` ${orderUnit}` : ""}
          </>
        )}
        {pending > 0 && <span className="text-[var(--dim)]">{t(` · 未到貨 ${pending} 次`, ` · ${pending} not arrived`)}</span>}
        {short > 0 && <span className="text-[var(--bad)]">{t(` · 送少咗 ${short} 次`, ` · ${short} short`)}</span>}
      </p>
      <p className="mt-0.5 text-xs text-[var(--dim)]">
        {t(`新嘅喺上面（已讀 ${data.days} 日）。撳一日去「落貨」睇嗰日張單。`, `Newest first (${data.days} days loaded). Tap a day to open it in Order slips.`)}
      </p>
      <ul className="mt-2 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        {hits.map((h) => (
          <li key={`${h.tab}-${h.item.row_number}`}>
            <button
              type="button"
              onClick={() => onOpenDay(h.tab)}
              aria-label={t(`去 ${h.tab} 嘅落貨單`, `Open the ${h.tab} order slip`)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left"
            >
              <span className="font-mono text-base font-semibold">{h.tab}</span>
              <span className="text-sm text-[var(--dim)]">{weekdayLabel(h.tab)}</span>
              {h.item.page && <span className="text-sm text-[var(--dim)]">{t(`第 ${h.item.page} 頁`, `p. ${h.item.page}`)}</span>}
              <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
                <span className="text-sm">
                  {t("落", "Ord")} <span className="font-mono font-bold text-[var(--accent-text)]">{h.item.order_qty || "—"}</span>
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
              {h.item.notes && !h.item.notes_is_formula && <span className="basis-full text-xs text-[var(--dim)]">{t("備註：", "Note: ")}{h.item.notes}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Filter chip (pages / problems); `count` shows how many rows it holds. */
function FilterChip({
  on,
  onClick,
  label,
  count,
  tone,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  count?: number;
  tone?: "bad";
}) {
  const offText = tone === "bad" ? "text-[var(--bad)]" : "text-[var(--text)]";
  const onCls = tone === "bad" ? "border-[var(--bad)] bg-[var(--bad)] text-[var(--bad-ink)]" : "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${
        on ? onCls : `border-[var(--border)] bg-[var(--surface)] ${offText}`
      }`}
    >
      {label}
      {count !== undefined && count > 0 && (
        <span aria-hidden="true" className={`rounded-full px-1.5 font-mono text-xs leading-5 ${on ? "bg-black/15" : "bg-[var(--surface-alt)]"}`}>
          {count}
        </span>
      )}
    </button>
  );
}

function ReadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center">
      <p className="text-base font-medium">{t("連唔到 Google Sheet", "Can't reach the Google Sheet")}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-[var(--dim)]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)]"
      >
        {t("再試一次", "Try again")}
      </button>
    </div>
  );
}

/** A request from elsewhere in the app (the 落貨 button on a 存貨 card) to
 *  open one day with the search pre-filled; `n` changes on every request. */
export type OrderJump = { tab: string; q: string; n: number };

export function OrdersView({ active, jump }: { active: boolean; jump?: OrderJump | null }) {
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
    refetchOnWindowFocus: active,
  });

  const activeTab = selectedTab ?? tabsQuery.data?.default_tab ?? "";

  const orderQuery = useQuery({
    queryKey: ["order", activeTab],
    queryFn: () => api.getOrder({ tab: activeTab }),
    enabled: activeTab !== "",
    staleTime: STALE_MS,
    refetchOnWindowFocus: active,
  });

  // Only read once 全部日子搵貨 is opened (it reads every day's tab).
  const allQuery = useQuery({
    ...allOrdersQuery(),
    enabled: mode === "all",
    refetchOnWindowFocus: active,
  });

  // Coming back to 落貨 from another section after STALE_MS: re-read
  // once (like coming back to the old separate app did).
  const shown = useRef(active);
  useEffect(() => {
    const was = shown.current;
    shown.current = active;
    if (active && !was) {
      for (const k of ORDER_QUERY_KEYS) void queryClient.refetchQueries({ queryKey: [k], stale: true, type: "active" });
    }
  }, [active, queryClient]);

  const pickDay = (tab: string) => {
    setSelectedTab(tab);
    setFilter("all");
  };

  const openDay = (tab: string, q: string) => {
    setSelectedTab(tab);
    setFilter("all");
    setSearch(q);
    setMode("day");
    window.scrollTo(0, 0);
  };

  // Opened from a 存貨 card's 落貨 list: go to that day, code in the search.
  useEffect(() => {
    if (jump) openDay(jump.tab, jump.q);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a new request
  }, [jump?.n]);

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

  // ‹ older / newer › step through the date tabs (newest first).
  const dateTabs = (tabsQuery.data?.tabs ?? []).filter((x) => x.is_date).map((x) => x.title);
  const at = dateTabs.indexOf(activeTab);
  const older = at >= 0 ? dateTabs[at + 1] : undefined;
  const newer = at > 0 ? dateTabs[at - 1] : undefined;
  const stepCls =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-xl leading-none disabled:opacity-30";

  return (
    <>
      {/* Status line: where this comes from, and that it doesn't poll. */}
      <section
        aria-label={__DEMO__ ? t("示範落貨單", "Demo order slips") : t("落貨單 Google Sheet", "Order slip Google Sheet")}
        className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--dim)]"
      >
        <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-[var(--accent)]" />
        <span className="font-medium text-[var(--text)]">{__DEMO__ ? t("示範落貨單（本機）", "Demo order slips (this browser)") : t("落貨單 Google Sheet", "Order slip Google Sheet")}</span>
        <span>
          {t("· 唔會自動更新，要最新撳「重新載入」", "· no auto refresh — tap \"Reload\" for the latest")}
        </span>
      </section>

      {/* View switch: one day ↔ search every day. */}
      <div
        role="tablist"
        aria-label={t("睇法", "View")}
        className="mt-3 grid grid-cols-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1 sm:inline-grid"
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
            className={`rounded-md px-4 py-1.5 text-sm font-medium ${
              mode === m ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--dim)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "all" ? (
        <>
          <h2 className="mt-4 text-xl font-bold">{t("全部日子搵貨", "Search all days")}</h2>
          <div className="pb-3 pt-2">
            <input
              type="search"
              autoFocus
              aria-label={t("全部日子搵貨", "Search all days")}
              placeholder={t("搵編號 / 中文名 / 英文名 / 送貨單號（全部日子）", "Code / Chinese / English name / DO no. (all days)")}
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] placeholder:text-[var(--dim)]"
            />
          </div>
          {allQuery.isPending ? (
            <p className="py-12 text-center text-sm text-[var(--dim)]">
              {t("讀緊全部日子…", "Reading every day…")}
            </p>
          ) : allQuery.error ? (
            <ReadError
              message={String(allQuery.error.message)}
              onRetry={() => {
                forgetCache();
                void allQuery.refetch();
              }}
            />
          ) : allQuery.data ? (
            <>
              {allQuery.data.skipped.length > 0 && (
                <p className="pb-2 text-xs text-[var(--bad)]">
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
          {/* The day: a big date heading that is itself the date picker
              (a dropdown, so the screen stays tidy as days are added),
              ‹ › to step a day, and the day's totals. */}
          <section className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!older}
                onClick={() => older && pickDay(older)}
                aria-label={t("上一日（較舊）", "Previous day (older)")}
                className={stepCls}
              >
                ‹
              </button>
              <div className="relative min-w-0 flex-1 rounded-[var(--radius)] px-1 text-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--accent)]">
                <h2 className="truncate">
                  <span className="font-mono text-2xl font-bold tracking-tight">{activeTab || t("落貨單", "Order Slip")}</span>
                  {activeTab && <span className="ml-2 text-base text-[var(--dim)]">{weekdayLabel(activeTab)}</span>}
                  {(tabsQuery.data?.tabs.length ?? 0) > 1 && (
                    <span aria-hidden="true" className="ml-1.5 text-sm text-[var(--dim)]">▾</span>
                  )}
                </h2>
                {tabsQuery.data && tabsQuery.data.tabs.length > 0 && (
                  <select
                    id="order-date"
                    aria-label={t("揀日期", "Choose a date")}
                    value={activeTab}
                    onChange={(e) => pickDay(e.target.value)}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  >
                    {tabsQuery.data.tabs.map((x) => (
                      <option key={x.title} value={x.title}>
                        {x.is_date ? `${x.title}（${weekdayLabel(x.title)}）` : x.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                disabled={!newer}
                onClick={() => newer && pickDay(newer)}
                aria-label={t("下一日（較新）", "Next day (newer)")}
                className={stepCls}
              >
                ›
              </button>
            </div>
            {data && (
              <div className="mt-3 grid grid-cols-3 divide-x divide-[var(--border)] rounded-[var(--radius)] bg-[var(--bg)] py-2 text-center" aria-label={t("呢日總數", "Totals for this day")}>
                <div>
                  <p className="font-mono text-xl font-semibold">{data.item_count}</p>
                  <p className="text-[11px] text-[var(--dim)]">{t("共幾樣", "Items")}</p>
                </div>
                <div>
                  <p className="font-mono text-xl font-semibold text-[var(--accent-text)]">{fmtQty(data.total_qty)}</p>
                  <p className="text-[11px] text-[var(--dim)]">{t("落貨總數", "Ordered")}</p>
                </div>
                <div>
                  <p className="font-mono text-xl font-semibold">{fmtQty(data.received_total_qty)}</p>
                  <p className="text-[11px] text-[var(--dim)]">{t("實收總數", "Received")}</p>
                </div>
              </div>
            )}
          </section>

          {/* Search + filters (problem chips carry their counts). */}
          <div className="pt-3">
            <input
              type="search"
              aria-label={t("搜尋貨品編號、名稱或送貨單號", "Search by code, name or delivery order number")}
              placeholder={t("搜尋編號 / 中文名 / 英文名 / 送貨單號", "Search code / Chinese name / English name / DO no.")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] placeholder:text-[var(--dim)]"
            />
            <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1" role="group" aria-label={t("篩選", "Filter")}>
              <FilterChip on={filter === "all"} onClick={() => setFilter("all")} label={t("全部", "All")} />
              {pages.map((p) => (
                <FilterChip key={p} on={filter === `page:${p}`} onClick={() => setFilter(`page:${p}`)} label={t(`第 ${p} 頁`, `Page ${p}`)} />
              ))}
              <FilterChip on={filter === "missing"} onClick={() => setFilter("missing")} label={t("倉存冇呢隻", "Not in stock")} count={data?.not_in_stock_count} tone="bad" />
              <FilterChip on={filter === "short"} onClick={() => setFilter("short")} label={t("送少咗", "Short")} count={data?.short_count} tone="bad" />
              <FilterChip on={filter === "pending"} onClick={() => setFilter("pending")} label={t("未到貨", "Not arrived")} count={data?.pending_count} />
            </div>
          </div>

          {/* Body states */}
          {tabsQuery.isPending || orderQuery.isPending ? (
            <p className="py-12 text-center text-sm text-[var(--dim)]">
              {t("讀緊 Google Sheet…", "Reading the Google Sheet…")}
            </p>
          ) : tabsQuery.error || orderQuery.error ? (
            <ReadError
              message={String(
                (orderQuery.error ?? tabsQuery.error)?.message ??
                  t("讀取失敗，請再試。", "Couldn't read it — please try again."),
              )}
              onRetry={() => {
                forgetCache();
                for (const k of ORDER_QUERY_KEYS) void queryClient.invalidateQueries({ queryKey: [k] });
              }}
            />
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
                <p className="pt-2 text-sm text-[var(--dim)]">
                  {t(`顯示 ${visible.length} / ${data?.item_count ?? 0} 樣`, `Showing ${visible.length} / ${data?.item_count ?? 0} items`)}
                </p>
              )}
              {grouped.map((g) => (
                <section key={g.page || "page"} className="mt-4" data-testid="order-page">
                  <div className="flex items-baseline justify-between px-1 pb-1.5">
                    <h3 className="text-sm font-semibold">{t(`第 ${g.page || "—"} 頁`, `Page ${g.page || "—"}`)}</h3>
                    <span className="font-mono text-xs text-[var(--dim)]">
                      {g.items.length} {t("樣 · 落貨", "items · ordered")}{" "}
                      {fmtQty(g.items.reduce((s, it) => s + (it.order_qty_num ?? 0), 0))} · {t("實收", "received")}{" "}
                      {fmtQty(g.items.reduce((s, it) => s + (it.received_qty_num ?? 0), 0))}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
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
    </>
  );
}
