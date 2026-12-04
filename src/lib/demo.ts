// The demo build (VITE_DEMO=1): no sign-in, sample data, everything kept in
// the visitor's browser. `__DEMO__` is a build-time constant (vite.config.ts),
// so the real build drops every demo branch and the code under src/demo/.

export const IS_DEMO: boolean = __DEMO__;

/** Where the demo keeps its tables (localStorage). */
export const DEMO_DB_KEY = "fa-demo-db-v1";

/**
 * Start over: clear what the visitor added or changed, then reload, which
 * writes the samples again, dated from today.
 */
export function startDemoOver() {
  try {
    localStorage.removeItem(DEMO_DB_KEY);
    // The once-a-day recurring catch-up (DashboardLayout) runs again for the new samples.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith("recurring-run:")) localStorage.removeItem(k);
    }
  } catch {
    // Storage blocked: the demo lived in memory only, and the reload clears it.
  }
  window.location.assign("/transactions");
}
