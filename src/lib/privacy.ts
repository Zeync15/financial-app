import { useSyncExternalStore } from "react";

// Hide-amounts switch. One app-wide flag, saved per device in localStorage.
// Display only: formatters read `amountsHidden()` and return MASK instead of
// the number. Pages call `useAmountsHidden()` so they re-render on a flip.

export const MASK = "••••";

const KEY_HIDDEN = "privacy.hidden";
const KEY_ON_OPEN = "privacy.hideOnOpen";
const KEY_ON_LEAVE = "privacy.hideOnLeave";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode / blocked storage: the setting just won't persist
  }
}

export interface PrivacySettings {
  hideOnOpen: boolean;
  hideOnLeave: boolean;
}

// Both settings default to on.
let settings: PrivacySettings = {
  hideOnOpen: read(KEY_ON_OPEN) !== "0",
  hideOnLeave: read(KEY_ON_LEAVE) !== "0",
};

// On open: hidden if "hide on open" is on, else whatever it was last time.
let hidden = settings.hideOnOpen ? true : read(KEY_HIDDEN) === "1";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function amountsHidden(): boolean {
  return hidden;
}

export function setAmountsHidden(value: boolean) {
  if (hidden === value) return;
  hidden = value;
  write(KEY_HIDDEN, value ? "1" : "0");
  emit();
}

export function toggleAmountsHidden() {
  setAmountsHidden(!hidden);
}

export function setPrivacySetting(key: keyof PrivacySettings, value: boolean) {
  settings = { ...settings, [key]: value };
  write(key === "hideOnOpen" ? KEY_ON_OPEN : KEY_ON_LEAVE, value ? "1" : "0");
  emit();
}

/** Subscribe a component to the hide flag; re-renders it on every flip. */
export function useAmountsHidden(): boolean {
  return useSyncExternalStore(subscribe, () => hidden);
}

export function usePrivacySettings(): PrivacySettings {
  return useSyncExternalStore(subscribe, () => settings);
}

/**
 * Masks the amounts inside a ready-made string, leaving other numbers alone:
 * "RM 458.25 a month · 3/12 paid" → "RM •••• a month · 3/12 paid",
 * "ETF · 68 units · + 6.6%" → "ETF · •••• units · + 6.6%".
 * Counts: a number right after "RM" or a 3-letter currency code, and a
 * number of units (units × price gives the value away). "1 unit" becomes
 * "•••• units" too, so the plural doesn't hint at the count.
 */
export function maskMoney(text: string): string {
  if (!hidden) return text;
  return text
    .replace(/\b(RM|[A-Z]{3})(\s?)-?[\d,]+(\.\d+)?/g, `$1$2${MASK}`)
    .replace(/\b[\d,]+(\.\d+)?\s+units?\b/g, `${MASK} units`);
}

/** "68 units" / "1 unit", or "•••• units" while amounts are hidden. */
export function formatUnits(n: number, maxDecimals = 6): string {
  if (hidden) return `${MASK} units`;
  return `${n.toLocaleString("en-MY", { maximumFractionDigits: maxDecimals })} ${n === 1 ? "unit" : "units"}`;
}

// Hide again when the app goes to the background (app switch, phone locked,
// another browser tab).
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && settings.hideOnLeave) {
      setAmountsHidden(true);
    }
  });
}
