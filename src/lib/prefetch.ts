// Each page's code and the data it loads first, so a page can be fetched
// before it is opened: in the background once the app has opened, and the
// moment a finger or pointer lands on its menu item. The page then mounts
// with its code already downloaded and its data in api.ts's read cache.
import type { ComponentType } from "react";
import { api } from "./api";
import { getRatesToMYR } from "./fxService";

type PageModule = Promise<{ default: ComponentType }>;

interface PageEntry {
  code: () => PageModule;
  data: string[];
}

// Keyed by the route, or by its first segment for the pages under it. App.tsx lazy-loads the pages from `code`.
export const PAGES = {
  "/dashboard": {
    code: () => import("@/pages/Dashboard"),
    data: ["/dashboard", "/accounts", "/loans", "/instalments", "/portfolios", "/settings", "/net-worth-records"],
  },
  "/dashboard/net-worth": {
    code: () => import("@/pages/NetWorth"),
    data: [
      "/net-worth-records",
      "/accounts",
      "/loans",
      "/instalments",
      "/portfolios",
      "/investment-flows",
      "/settings",
    ],
  },
  "/transactions": { code: () => import("@/pages/Transactions"), data: ["/transactions", "/categories"] },
  "/budgets": { code: () => import("@/pages/Budgets"), data: ["/budgets", "/categories"] },
  "/categories": { code: () => import("@/pages/Categories"), data: ["/categories"] },
  "/investments": {
    code: () => import("@/pages/Investments"),
    data: ["/portfolios", "/investment-flows", "/settings"],
  },
  "/retirement": { code: () => import("@/pages/Retirement"), data: ["/retirement"] },
  "/loans": { code: () => import("@/pages/Loans"), data: ["/loans"] },
  "/instalments": { code: () => import("@/pages/Instalments"), data: ["/instalments"] },
  "/recurring": { code: () => import("@/pages/RecurringTransactions"), data: ["/recurring-transactions"] },
} satisfies Record<string, PageEntry>;

type PageKey = keyof typeof PAGES;

function entryFor(pathname: string): PageEntry | undefined {
  const first = "/" + (pathname.split("/")[1] ?? "");
  return PAGES[pathname as PageKey] ?? PAGES[first as PageKey];
}

/** Download a page's code (no data). Safe to call often: the browser caches it. */
export function preloadCode(pathname: string) {
  entryFor(pathname)?.code().catch(() => {});
}

/**
 * Download a page's code and load its data into the read cache. Repeat calls
 * are cheap: api.get answers recent paths from the cache and shares requests
 * already running.
 */
export function prefetchPage(pathname: string) {
  const entry = entryFor(pathname);
  if (!entry) return;
  entry.code().catch(() => {});
  for (const path of entry.data) {
    const p = api.get<unknown>(path);
    // Holdings in other currencies need their MYR rates for the first paint too.
    if (path === "/portfolios") {
      p.then((ps) =>
        getRatesToMYR(
          (ps as { holdings: { currency: string }[] }[]).flatMap((x) => x.holdings.map((h) => h.currency)),
        ),
      ).catch(() => {});
    } else {
      p.catch(() => {});
    }
  }
}

/** Run once the browser is idle, so it never competes with the page being opened. */
export function whenIdle(fn: () => void, timeout = 2000) {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 1200);
}
