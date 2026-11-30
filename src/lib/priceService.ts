// Client-side market prices and symbol look-up. Two free sources, both called
// straight from the browser:
//
// - Finnhub (official free plan, key in VITE_FINNHUB_API_KEY): US stocks and
//   ETFs, and crypto as exchange pairs (BINANCE:BTCUSDT). Plain "BTC" on
//   Finnhub is a US-listed fund, not Bitcoin.
// - TradingView's public screener (no key, unofficial): Bursa Malaysia, by
//   short name (MYX:MAYBANK). Roughly 15 minutes behind. If it stops working,
//   Bursa holdings keep their last price and can be typed by hand.
//
// Every function returns null / [] on a missing key, network error or no data,
// so the page keeps working with the prices it already has.

export type PriceSource = "finnhub" | "tradingview";

export interface Quote {
  price: number;
  // The day's move in percent; null when the source doesn't give one.
  changePct: number | null;
}

export interface SymbolMatch {
  // What the app shows and saves as the holding's symbol (VGT, MAYBANK, BTC).
  symbol: string;
  // What the source is asked for (VGT, MYX:MAYBANK, BINANCE:BTCUSDT).
  quoteSymbol: string;
  source: PriceSource;
  name: string;
  type: "stock" | "etf" | "crypto" | "reit";
  currency: string;
  // Second line under the name, e.g. "ETF · US-listed" or "Stock · Bursa Malaysia · code 1155".
  detail: string;
  price: number | null;
  changePct: number | null;
}

const FINNHUB_KEY = import.meta.env.VITE_FINNHUB_API_KEY as string | undefined;
const FINNHUB_BASE = "https://finnhub.io/api/v1";
const TV_SCAN = "https://scanner.tradingview.com/malaysia/scan";

interface PricedHolding {
  symbol: string;
  currency: string;
  priceSource?: string | null;
  quoteSymbol?: string | null;
}

// Where a holding's price comes from, or null when it is typed by hand.
// Holdings saved before price_source existed: USD ones still use Finnhub by
// their symbol, as they always did.
export function priceSourceOf(h: PricedHolding): { source: PriceSource; quoteSymbol: string } | null {
  if (h.priceSource === "finnhub" || h.priceSource === "tradingview") {
    return { source: h.priceSource, quoteSymbol: h.quoteSymbol || h.symbol };
  }
  if (h.currency === "USD") return { source: "finnhub", quoteSymbol: h.symbol };
  return null;
}

export function isAutoPriceable(h: PricedHolding): boolean {
  return priceSourceOf(h) !== null;
}

export const quoteKey = (source: PriceSource, quoteSymbol: string) => `${source}|${quoteSymbol}`;

// ─── Finnhub ────────────────────────────────────────────────────────────────
async function finnhub<T>(path: string): Promise<T | null> {
  if (!FINNHUB_KEY) return null;
  try {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(`${FINNHUB_BASE}${path}${sep}token=${FINNHUB_KEY}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function finnhubQuote(symbol: string): Promise<Quote | null> {
  const data = await finnhub<{ c?: number; dp?: number | null }>(`/quote?symbol=${encodeURIComponent(symbol)}`);
  // Finnhub returns c = 0 for unknown symbols; treat that as no data.
  if (!data?.c || data.c <= 0) return null;
  return { price: data.c, changePct: typeof data.dp === "number" ? data.dp : null };
}

async function finnhubSearch(q: string): Promise<SymbolMatch[]> {
  const data = await finnhub<{ result?: { symbol: string; description: string; type: string }[] }>(
    `/search?q=${encodeURIComponent(q)}&exchange=US`,
  );
  const rows = (data?.result ?? []).filter((r) => r.symbol && !r.symbol.includes(".")).slice(0, 5);
  const quotes = await Promise.all(rows.map((r) => finnhubQuote(r.symbol)));
  return rows.map((r, i) => {
    const etf = r.type === "ETP";
    return {
      symbol: r.symbol,
      quoteSymbol: r.symbol,
      source: "finnhub" as const,
      name: titleCase(r.description),
      type: etf ? ("etf" as const) : ("stock" as const),
      currency: "USD",
      detail: `${etf ? "ETF" : "Stock"} · US-listed`,
      price: quotes[i]?.price ?? null,
      changePct: quotes[i]?.changePct ?? null,
    };
  });
}

const COIN_NAMES: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  BNB: "BNB",
  XRP: "XRP",
  ADA: "Cardano",
  DOGE: "Dogecoin",
  DOT: "Polkadot",
  AVAX: "Avalanche",
  LINK: "Chainlink",
  LTC: "Litecoin",
  TRX: "TRON",
  MATIC: "Polygon",
  POL: "Polygon",
};

// Crypto: Finnhub's search doesn't list coins, so try the Binance USDT pair.
async function finnhubCrypto(q: string): Promise<SymbolMatch[]> {
  const coin = q.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/.test(coin)) return [];
  const quoteSymbol = `BINANCE:${coin}USDT`;
  const quote = await finnhubQuote(quoteSymbol);
  if (!quote) return [];
  return [
    {
      symbol: coin,
      quoteSymbol,
      source: "finnhub",
      name: COIN_NAMES[coin] ?? `${coin} (crypto)`,
      type: "crypto",
      currency: "USD",
      detail: `Crypto · ${coin}/USDT on Binance`,
      price: quote.price,
      changePct: quote.changePct,
    },
  ];
}

// ─── TradingView (Bursa) ──────────────────────────────────────────────────────
const TV_COLS = ["name", "description", "close", "change", "type", "isin", "currency"];
type TvRow = { s: string; d: unknown[] };

// Sent as text/plain (no Content-Type header) so the browser skips the CORS
// pre-check, which TradingView only allows for a few headers.
async function tvScan(body: object): Promise<TvRow[]> {
  try {
    const res = await fetch(TV_SCAN, { method: "POST", body: JSON.stringify(body) });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: TvRow[] };
    return data.data ?? [];
  } catch {
    return [];
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function tvMatch(r: TvRow): SymbolMatch {
  const [name, description, close, change, type, isin, currency] = r.d;
  const code = str(isin).match(/^MYL(\d{4})/)?.[1];
  const reit = /\bREIT\b|real estate investment trust/i.test(str(description));
  const kind = reit ? "reit" : str(type) === "fund" ? "etf" : "stock";
  const label = kind === "reit" ? "REIT" : kind === "etf" ? "ETF" : "Stock";
  return {
    symbol: str(name),
    quoteSymbol: r.s,
    source: "tradingview",
    name: str(description) || str(name),
    type: kind,
    currency: str(currency) || "MYR",
    detail: `${label} · Bursa Malaysia${code ? ` · code ${code}` : ""}`,
    price: num(close),
    changePct: num(change),
  };
}

async function tradingViewSearch(q: string): Promise<SymbolMatch[]> {
  const scan = (left: string, right: string) =>
    tvScan({ filter: [{ left, operation: "match", right }], columns: TV_COLS, range: [0, 6] });
  // A stock code (8664) is part of the ISIN (MYL8664OO004); anything else is
  // matched against the short name and the company name.
  const batches = /^\d{4}$/.test(q)
    ? [await scan("isin", `MYL${q}`)]
    : await Promise.all([scan("name", q), scan("description", q)]);
  const seen = new Set<string>();
  const out: SymbolMatch[] = [];
  for (const r of batches.flat()) {
    if (seen.has(r.s)) continue;
    seen.add(r.s);
    out.push(tvMatch(r));
  }
  // The exact short name first (typing "maybank" puts MAYBANK on top).
  const exact = out.filter((m) => m.symbol === q.toUpperCase());
  return [...exact, ...out.filter((m) => m.symbol !== q.toUpperCase())].slice(0, 6);
}

async function tradingViewQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  if (symbols.length === 0) return {};
  const rows = await tvScan({ symbols: { tickers: symbols }, columns: ["close", "change"] });
  const out: Record<string, Quote> = {};
  for (const r of rows) {
    const price = num(r.d[0]);
    if (price != null && price > 0) out[r.s] = { price, changePct: num(r.d[1]) };
  }
  return out;
}

// ─── public ──────────────────────────────────────────────────────────────────
// Latest prices for many holdings at once, keyed by quoteKey(). Bursa holdings
// go to TradingView in one request; the rest one by one to Finnhub.
export async function getQuotes(
  items: { source: PriceSource; quoteSymbol: string }[],
): Promise<Record<string, Quote>> {
  const tv = [...new Set(items.filter((i) => i.source === "tradingview").map((i) => i.quoteSymbol))];
  const fh = [...new Set(items.filter((i) => i.source === "finnhub").map((i) => i.quoteSymbol))];
  const [tvQuotes, fhQuotes] = await Promise.all([
    tradingViewQuotes(tv),
    Promise.all(fh.map(async (q) => [q, await finnhubQuote(q)] as const)),
  ]);
  const out: Record<string, Quote> = {};
  for (const [q, quote] of Object.entries(tvQuotes)) out[quoteKey("tradingview", q)] = quote;
  for (const [q, quote] of fhQuotes) if (quote) out[quoteKey("finnhub", q)] = quote;
  return out;
}

// Look a symbol or name up for the Add Holding form. MYR looks on Bursa
// (TradingView); USD looks on US exchanges and for a crypto pair (Finnhub).
// Other currencies have no free source: the price is typed.
export async function searchSymbols(query: string, currency: string): Promise<SymbolMatch[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  if (currency === "MYR") return tradingViewSearch(q);
  if (currency === "USD") {
    const [crypto, us] = await Promise.all([finnhubCrypto(q), finnhubSearch(q)]);
    // A coin first (BTC means Bitcoin more often than the fund named BTC),
    // then an exact ticker, then the rest.
    const exact = us.filter((m) => m.symbol === q.toUpperCase());
    const rest = us.filter((m) => m.symbol !== q.toUpperCase());
    return [...crypto, ...exact, ...rest].slice(0, 6);
  }
  return [];
}

// Finnhub names come in capitals ("VANGUARD INFO TECH ETF").
function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Etf|Reit|Usa|Us)\b/g, (m) => m.toUpperCase());
}
