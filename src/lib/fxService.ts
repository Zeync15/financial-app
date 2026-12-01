// Currency conversion to MYR for the investments total. Uses open.er-api.com —
// free, no API key, CORS-enabled. Rates are cached in memory and in
// localStorage for a few hours, so opening the app again doesn't wait on this
// outside service. Returns null on failure; callers should treat a null rate
// as "can't convert" rather than assuming parity.

const TTL_MS = 6 * 60 * 60 * 1000;
const STORE_KEY = "fx-rates-to-myr";

type Entry = { rate: number; at: number };

function loadStored(): Map<string, Entry> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return new Map(Object.entries(JSON.parse(raw) as Record<string, Entry>));
  } catch {
    // Storage blocked or corrupt: start empty.
  }
  return new Map();
}

const cache = loadStored();

function saveStored() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch {
    // Storage full or blocked: the in-memory cache still works.
  }
}

// How many MYR one unit of `currency` is worth. MYR -> 1. null if unavailable.
export async function getRateToMYR(currency: string): Promise<number | null> {
  if (currency === "MYR") return 1;
  const hit = cache.get(currency);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rate;
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${currency}`);
    if (!res.ok) return hit?.rate ?? null;
    const data = (await res.json()) as {
      result?: string;
      rates?: Record<string, number>;
    };
    const rate = data.rates?.MYR;
    if (data.result === "success" && typeof rate === "number" && rate > 0) {
      cache.set(currency, { rate, at: Date.now() });
      saveStored();
      return rate;
    }
    return hit?.rate ?? null;
  } catch {
    // Offline or the service is down: an old rate beats none.
    return hit?.rate ?? null;
  }
}

// The rates already known, however old, without a request (MYR is 1; unknown ones are left out).
export function peekRatesToMYR(currencies: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of new Set(currencies)) {
    if (c === "MYR") out[c] = 1;
    else {
      const hit = cache.get(c);
      if (hit) out[c] = hit.rate;
    }
  }
  return out;
}

// Resolve MYR rates for a set of currencies in parallel.
export async function getRatesToMYR(currencies: string[]): Promise<Record<string, number | null>> {
  const unique = [...new Set(currencies)];
  const entries = await Promise.all(unique.map(async (c) => [c, await getRateToMYR(c)] as const));
  return Object.fromEntries(entries);
}
