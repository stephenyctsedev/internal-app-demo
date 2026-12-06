// 倉庫存貨 — one app, three sections:
//   存貨      the item list (倉庫存貨 Sheet, 倉庫 permission)
//   出入記錄  the movement log (same Sheet, same permission)
//   落貨      the daily order slips (落貨單 Sheet, 落貨 permission — was
//             the separate 落貨記錄 app). Each 存貨 card also has a 落貨
//             button (that item's order days) when 落貨 is on the page.
// 倉庫 and 落貨 stay two permissions in the 鑰匙簿: the server tells the
// page each one's 閱讀／寫入 (shared/access.ts), and a section someone
// isn't approved for simply isn't there. ?app=orderslip (old 落貨 links and
// home-screen icons) opens on 落貨; the section in use is kept in the URL
// hash (#stock / #log / #orders) so a reload stays put.
//
// Sections mount the first time they are opened and then stay mounted
// (hidden) so search, filters and selection survive switching; each gets
// `active` so a hidden one stops polling the Sheet.

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { LangToggle, t, useDocTitle, useLang } from "../../shared/i18n";
import { levelOf, type Level } from "../../shared/access";
import { StockArea, STOCK_QUERY_KEYS } from "./StockArea";
import { OrdersView, ORDER_QUERY_KEYS, type OrderJump } from "./orders/OrdersView";
import { forgetCache } from "./orders/api";

type Section = "stock" | "log" | "orders";

const LEVEL: Record<Section, Level> = {
  stock: levelOf("stock"),
  log: levelOf("stock"),
  orders: levelOf("orderslip"),
};
const SECTIONS = (["stock", "log", "orders"] as const).filter((s) => LEVEL[s] !== null);

function initialSection(): Section {
  const fallback: Section = SECTIONS[0] ?? "stock";
  try {
    const hash = location.hash.slice(1);
    if ((SECTIONS as readonly string[]).includes(hash)) return hash as Section;
    const app = new URLSearchParams(location.search).get("app");
    if (app === "orderslip" && SECTIONS.includes("orders")) return "orders";
  } catch {
    // sandboxed frame
  }
  return fallback;
}

function sectionLabel(s: Section): string {
  return s === "stock" ? t("存貨", "Stock") : s === "log" ? t("出入記錄", "Stock log") : t("落貨", "Order slips");
}

function SectionIcon({ section }: { section: Section }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 22,
    height: 22,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (section === "stock") {
    // boxes on a shelf
    return (
      <svg {...common}>
        <path d="M3.5 20.5h17M5 20.5V4M19 20.5V4" />
        <rect x="7" y="13" width="5" height="5" rx="0.8" />
        <rect x="12.5" y="14.5" width="4" height="3.5" rx="0.8" />
        <rect x="7.5" y="6" width="8" height="5" rx="0.8" />
      </svg>
    );
  }
  if (section === "log") {
    // list with in / out arrows
    return (
      <svg {...common}>
        <path d="M4 7l2.5-2.5L9 7M6.5 4.5v8M20 17l-2.5 2.5L15 17M17.5 19.5v-8" />
        <path d="M11.5 6h4M11.5 10h4M8.5 14h4M8.5 18h4" />
      </svg>
    );
  }
  // clipboard order slip
  return (
    <svg {...common}>
      <rect x="5" y="4.5" width="14" height="16.5" rx="2" />
      <path d="M9 4.5V3.5h6v1M8.5 10h7M8.5 13.5h7M8.5 17h4" />
    </svg>
  );
}

/** The 倉庫 app icon (orange, shelf with boxes), drawn inline so the
 *  claude.ai artifact build has it too. */
function AppIcon() {
  return (
    <svg viewBox="0 0 512 512" width="36" height="36" aria-hidden="true" className="shrink-0">
      <rect width="512" height="512" rx="112" fill="#ea580c" />
      <g fill="#fff">
        <rect x="150" y="150" width="84" height="76" rx="8" />
        <rect x="248" y="122" width="112" height="104" rx="8" />
        <rect x="150" y="282" width="128" height="94" rx="8" />
        <rect x="292" y="314" width="70" height="62" rx="8" />
      </g>
      <g stroke="#fff" strokeWidth="24" strokeLinecap="round" fill="none">
        <path d="M122 104v304M390 104v304M122 240h268M122 390h268" />
      </g>
    </svg>
  );
}

export function App() {
  useLang();
  useDocTitle("倉庫存貨", "Warehouse Stock");
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>(initialSection);
  // Sections opened at least once (then kept mounted).
  const [opened, setOpened] = useState<ReadonlySet<Section>>(() => new Set([section]));
  const [selecting, setSelecting] = useState(false);
  // 存貨 card → 落貨 button → a day: open it in the 落貨 section.
  const [orderJump, setOrderJump] = useState<OrderJump | null>(null);
  const scrollY = useRef<Partial<Record<Section, number>>>({});

  const go = (next: Section) => {
    if (next === section) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    scrollY.current[section] = window.scrollY;
    setSection(next);
    setOpened((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
    if (__WEB__ || __DEMO__) {
      try {
        history.replaceState(history.state, "", `#${next}`);
      } catch {
        // ignore
      }
    }
  };
  // Each section keeps its own scroll position.
  useLayoutEffect(() => {
    window.scrollTo(0, scrollY.current[section] ?? 0);
  }, [section]);

  const onSelecting = useCallback((on: boolean) => setSelecting(on), []);
  const openOrderDay = (tab: string, code: string) => {
    setOrderJump((j) => ({ tab, q: code, n: (j?.n ?? 0) + 1 }));
    go("orders");
  };

  const isOrders = section === "orders";
  const keys: readonly string[] = isOrders ? ORDER_QUERY_KEYS : STOCK_QUERY_KEYS;
  const fetching = useIsFetching({ predicate: (q) => keys.includes(String(q.queryKey[0])) }) > 0;
  const reload = () => {
    // 落貨 keeps a stock-name join and tab-id cache: drop them so a reload
    // is fully fresh. Only the section on screen is re-read.
    if (isOrders) forgetCache();
    for (const k of keys) void queryClient.invalidateQueries({ queryKey: [k] });
  };
  const readOnly = LEVEL[section] === "read";

  let panels: ReactNode = null;
  if (SECTIONS.length === 0) {
    panels = <p className="py-12 text-center text-[var(--dim)]">{t("你冇權限用呢個 app。", "You don't have access to this app.")}</p>;
  } else {
    const stockOn = section === "stock" || section === "log";
    panels = (
      <>
        {(opened.has("stock") || opened.has("log")) && LEVEL.stock && (
          <div id="panel-stock" role="tabpanel" aria-label={sectionLabel(stockOn ? section : "stock")} hidden={!stockOn}>
            <StockArea
              view={section === "log" ? "history" : "stock"}
              active={stockOn}
              onSelecting={onSelecting}
              onOpenOrderDay={LEVEL.orders ? openOrderDay : undefined}
            />
          </div>
        )}
        {opened.has("orders") && LEVEL.orders && (
          <div id="panel-orders" role="tabpanel" aria-label={sectionLabel("orders")} hidden={!isOrders}>
            <OrdersView active={isOrders} jump={orderJump} />
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="mx-auto max-w-5xl px-4 pb-3 pt-3">
        <div className="flex items-center gap-3">
          <AppIcon />
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold leading-tight tracking-tight">{t("倉庫存貨", "Warehouse Stock")}</h1>
            <p className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
              <span className="truncate">Demo Co.</span>
              {readOnly && (
                <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-px text-[11px] font-semibold text-[var(--dim)]">
                  {t("只可閱讀", "View only")}
                </span>
              )}
            </p>
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={reload}
              disabled={fetching}
              aria-label={t("重新載入", "Reload")}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold leading-none text-[var(--dim)] disabled:opacity-60"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={fetching ? "animate-spin" : ""}
              >
                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                <path d="M13.5 2.5v3h-3" />
              </svg>
              <span className="max-sm:sr-only">{t("重新載入", "Reload")}</span>
            </button>
            <LangToggle />
          </span>
        </div>

        {/* Sections: a bottom tab bar on phones, tabs under the title on
            wider screens. While selecting items the phone bar makes way
            for the bulk action bar. */}
        {SECTIONS.length > 1 && (
          <nav
            aria-label={t("分頁", "Sections")}
            className={`fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_8px_rgba(0,0,0,0.06)] md:static md:z-auto md:mt-4 md:border-0 md:bg-transparent md:pb-0 md:shadow-none ${
              selecting ? "max-md:hidden" : ""
            }`}
          >
            <div role="tablist" className="mx-auto flex max-w-md md:inline-flex md:max-w-none md:gap-1 md:rounded-[var(--radius)] md:border md:border-[var(--border)] md:bg-[var(--surface)] md:p-1">
              {SECTIONS.map((s) => {
                const on = s === section;
                return (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    aria-controls={s === "orders" ? "panel-orders" : "panel-stock"}
                    onClick={() => go(s)}
                    className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 pb-1.5 pt-2 text-[11px] font-medium md:min-h-0 md:flex-none md:flex-row md:gap-2 md:rounded-md md:px-4 md:py-1.5 md:text-sm ${
                      on ? "text-[var(--accent-text)] md:bg-[var(--accent)] md:text-[var(--accent-ink)]" : "text-[var(--dim)]"
                    }`}
                  >
                    {on && <span aria-hidden="true" className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-[var(--accent)] md:hidden" />}
                    <SectionIcon section={s} />
                    {sectionLabel(s)}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      <main className={`mx-auto max-w-5xl px-4 md:pb-10 ${SECTIONS.length > 1 ? "pb-24" : "pb-10"}`}>{panels}</main>
    </div>
  );
}
