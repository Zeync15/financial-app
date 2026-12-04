import { useEffect, useMemo, useRef, useState } from "react";
import { message } from "antd";
import { useLocation, useNavigate } from "react-router-dom";
import {
  PlusOutlined,
  ReloadOutlined,
  RiseOutlined,
  FallOutlined,
  AppstoreOutlined,
  EditOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { api } from "@/lib/api";
import EmptyState from "@/components/common/EmptyState";
import { RailCardsSkeleton } from "@/components/common/Skeleton";
import PrivacyToggle from "@/components/common/PrivacyToggle";
import { MASK, amountsHidden, formatUnits, useAmountsHidden } from "@/lib/privacy";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useFabAction } from "@/hooks/useFabAction";
import {
  getQuotes,
  isAutoPriceable,
  priceSourceOf,
  quoteKey,
  searchSymbols,
  type PriceSource,
  type SymbolMatch,
} from "@/lib/priceService";
import { getRatesToMYR, peekRatesToMYR } from "@/lib/fxService";
import {
  Modal,
  FormBody,
  Row,
  Field,
  TextInput,
  AmountInput,
  DateInput,
  Segmented,
  FormFooter,
  useFormState,
} from "@/components/forms/FormKit";
import DemoChip from "@/components/common/DemoChip";

dayjs.extend(relativeTime);

interface Holding {
  id: string;
  portfolioId: string;
  symbol: string;
  name: string | null;
  type: string;
  quantity: string;
  avgCostPrice: string;
  currency: string;
  currentPrice: string | null;
  priceUpdatedAt: string | null;
  color: string | null;
  priceSource: PriceSource | null;
  quoteSymbol: string | null;
  dayChangePct: string | null;
}
interface Portfolio {
  id: string;
  name: string;
  currency: string;
  holdings: Holding[];
  totalValue: number;
}
interface Flow {
  id: string;
  kind: "deposit" | "withdraw";
  amount: string;
  date: string;
  note: string | null;
}

type Tab = "holdings" | "deposits" | "allocation";

// Holding colours. New holdings get the next one not in use; old ones without
// a stored colour keep the colour hashed from their symbol.
const PALETTE = [
  "#1ec98a", "#1677ff", "#fa8c16", "#722ed1", "#13c2c2",
  "#ff6b6b", "#faad14", "#eb2f96", "#52c41a", "#9aa3ad",
];
function colorFor(symbol: string) {
  let h = 0;
  for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length]!;
}
function nextColor(used: string[]) {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  return PALETTE.find((c) => !taken.has(c.toLowerCase())) ?? PALETTE[used.length % PALETTE.length]!;
}

const TYPE_OPTS = [
  { value: "etf", label: "ETF" },
  { value: "stock", label: "Stock" },
  { value: "crypto", label: "Crypto" },
  { value: "bond", label: "Bond" },
  { value: "mutual_fund", label: "Fund" },
  { value: "reit", label: "REIT" },
];
const typeLabel = (t: string) => TYPE_OPTS.find((o) => o.value === t)?.label ?? t;

const CUR_OPTS = ["USD", "MYR", "SGD", "EUR", "GBP"];

// Colours for the allocation charts by type and by currency.
const TYPE_COLORS: Record<string, string> = {
  etf: "#1677ff",
  stock: "#fa8c16",
  crypto: "#722ed1",
  bond: "#13c2c2",
  mutual_fund: "#eb2f96",
  reit: "#52c41a",
};
const CUR_COLORS = ["#1ec98a", "#faad14", "#1677ff", "#ff6b6b", "#9aa3ad"];

const CASH_KEY = "investments.cash_at_broker";
const CASH_DATE_KEY = "investments.cash_as_of";

// Every money amount on the page goes through `fmt`, so hiding amounts here
// turns "RM 1,234.56" into "RM ••••" and "+ RM 12.00" into "+ RM ••••".
const fmt = (n: number) =>
  amountsHidden()
    ? MASK
    : n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// "RM 1,234.56" for MYR, "USD 1,234.56" otherwise.
const money = (cur: string, n: number) => `${cur === "MYR" ? "RM" : cur} ${fmt(Math.abs(n))}`;
const signed = (cur: string, n: number) => `${n < 0 ? "− " : "+ "}${money(cur, n)}`;
const pct = (n: number, digits = 1) => `${n < 0 ? "−" : "+"}${Math.abs(n).toFixed(digits)}%`;

interface EnrichedHolding {
  raw: Holding;
  color: string;
  units: number;
  avgCost: number;
  price: number;
  hasMarketPrice: boolean;
  auto: boolean;
  marketValueNative: number;
  costNative: number;
  gainNative: number;
  gainPct: number;
  marketValueMyr: number;
  costMyr: number;
  weight: number;
  dayChange: number | null;
}

function Donut({
  size = 150,
  thick = 18,
  data,
  children,
}: {
  size?: number;
  thick?: number;
  data: { color: string; weight: number }[];
  children?: React.ReactNode;
}) {
  const r = (size - thick) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={thick}
        />
        {data.map((d, i) => {
          const len = (d.weight / 100) * c;
          const seg = (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={d.color}
              strokeWidth={thick}
              strokeDasharray={`${len} ${c - len}`}
              strokeDashoffset={-off}
            />
          );
          off += len;
          return seg;
        })}
      </svg>
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "grid",
          placeItems: "center",
          textAlign: "center",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function GLPill({ value, pct: p }: { value: number; pct: number }) {
  const down = value < 0;
  return (
    <span className={"pill " + (down ? "down" : "up")}>
      {down ? <FallOutlined /> : <RiseOutlined />}
      {pct(p)}
    </span>
  );
}

// One label / value line in a summary panel.
function SummaryRow({
  label,
  value,
  color,
  icon,
  strong,
  last,
  action,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  color?: string;
  icon?: React.ReactNode;
  strong?: boolean;
  last?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "11px 0",
        borderBottom: last ? "none" : "1px solid var(--line-soft)",
      }}
    >
      <span
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          color: strong ? "var(--t1)" : "var(--t2)",
          fontWeight: strong ? 600 : 400,
          fontSize: 13.5,
        }}
      >
        {icon}
        {label}
      </span>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          color: color ?? "var(--t1)",
          fontWeight: 600,
          fontSize: 14,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {value}
        {action}
      </span>
    </div>
  );
}

// When the holding's price is from, so an old price is easy to spot.
function priceNote(h: Holding): string {
  if (!h.currentPrice || Number(h.currentPrice) <= 0) return "No price yet, using your cost";
  const when = h.priceUpdatedAt ? dayjs(h.priceUpdatedAt) : null;
  const src = priceSourceOf(h);
  if (!src) return when ? `Price you set, ${when.format("D MMM")}` : "Price you set";
  const ago = when ? when.fromNow() : "";
  return src.source === "tradingview" ? `Bursa price, ${ago}` : `Price ${ago}`;
}

function HoldingCard({
  h,
  isMobile,
  onClick,
  onSavePrice,
}: {
  h: EnrichedHolding;
  isMobile: boolean;
  onClick: () => void;
  onSavePrice?: (raw: string) => void;
}) {
  const cur = h.raw.currency;
  const up = h.gainNative >= 0;
  const gainColor = up ? "var(--pos)" : "var(--neg)";
  const stats: { label: string; value: string; color?: string }[] = [
    {
      label: "Today",
      value: h.dayChange == null ? "—" : `${pct(h.dayChange, 2)}`,
      color: h.dayChange == null ? "var(--t3)" : h.dayChange >= 0 ? "var(--pos)" : "var(--neg)",
    },
    { label: "Avg cost", value: fmt(h.avgCost) },
    { label: "Cost", value: fmt(h.costNative) },
    {
      label: "Gain / Loss",
      value: h.hasMarketPrice ? `${up ? "+" : "−"} ${fmt(Math.abs(h.gainNative))}` : "—",
      color: h.hasMarketPrice ? gainColor : "var(--t3)",
    },
    {
      label: "Return",
      value: h.hasMarketPrice ? pct(h.gainPct) : "—",
      color: h.hasMarketPrice ? gainColor : "var(--t3)",
    },
  ];
  const units = formatUnits(h.units);
  const lbl = { fontSize: isMobile ? 10.5 : 11.5 };
  const val = { fontSize: isMobile ? 14 : 15 };
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className="glass"
      style={{ padding: isMobile ? 15 : 20, marginBottom: isMobile ? 12 : 14, cursor: "pointer" }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                padding: "2px 8px",
                borderRadius: 6,
                fontSize: h.raw.name ? 12 : isMobile ? 14 : 15,
                fontWeight: 700,
                letterSpacing: "0.02em",
                color: h.color,
                background: `color-mix(in oklab, ${h.color} 22%, transparent)`,
              }}
            >
              {h.raw.symbol}
            </span>
            <span style={{ fontSize: 12, color: "var(--t3)" }}>
              {typeLabel(h.raw.type)} · {cur} · {units}
            </span>
          </div>
          {/* The full name as the title; without one the symbol tag alone names it. */}
          {h.raw.name && (
            <div
              style={{
                fontSize: isMobile ? 14.5 : 16,
                fontWeight: 600,
                color: "var(--t1)",
                marginTop: 6,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {h.raw.name}
            </div>
          )}
        </div>
        <div style={{ textAlign: "right", flex: "0 0 auto" }}>
          <div className="stat-val" style={{ fontSize: isMobile ? 15 : 18 }}>
            {money(cur, h.marketValueNative)}
          </div>
          {cur !== "MYR" && h.marketValueMyr > 0 && (
            <div style={{ fontSize: 12, color: "var(--t3)", marginTop: 3, fontVariantNumeric: "tabular-nums" }}>
              ≈ RM {fmt(h.marketValueMyr)}
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "repeat(3, minmax(0, 1fr))" : "repeat(6, minmax(0, 1fr))",
          gap: isMobile ? "12px 10px" : 16,
          marginTop: 16,
        }}
      >
        <div>
          <div className="stat-label" style={lbl}>Price</div>
          {onSavePrice ? (
            <input
              defaultValue={h.raw.currentPrice ? String(Number(h.raw.currentPrice)) : ""}
              placeholder="Set"
              inputMode="decimal"
              aria-label={`Price of ${h.raw.symbol}`}
              className="fld-input"
              style={{ height: 32, padding: "0 8px", fontSize: 14, maxWidth: 110 }}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => onSavePrice(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          ) : (
            <div className="stat-val" style={val}>{fmt(h.price)}</div>
          )}
        </div>
        {stats.map((s) => (
          <div key={s.label}>
            <div className="stat-label" style={lbl}>{s.label}</div>
            <div className="stat-val" style={{ ...val, color: s.color ?? "var(--t1)" }}>{s.value}</div>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 10,
          fontSize: 12,
          color: "var(--t3)",
          margin: "14px 0 7px",
        }}
      >
        <span>{h.weight.toFixed(1)}% of portfolio</span>
        <span>{priceNote(h.raw)}</span>
      </div>
      <div className="bar-track">
        <div className="bar-fill" style={{ width: `${h.weight}%`, background: h.color }} />
      </div>
    </div>
  );
}

// ─── Add / Edit Holding ──────────────────────────────────────────────────────
interface HoldingFormState {
  query: string;
  name: string;
  currency: string;
  type: string;
  quantity: string;
  avgCostPrice: string;
  // Typed price, for holdings no source can price.
  manualPrice: string;
  // The look-up result the holding is priced from; null = typed by hand.
  match: SymbolMatch | null;
}

export interface HoldingSubmit {
  symbol: string;
  name: string | null;
  type: string;
  currency: string;
  quantity: string;
  avgCostPrice: string;
  priceSource: PriceSource | null;
  quoteSymbol: string | null;
  currentPrice?: string;
  dayChangePct?: string | null;
  priceUpdatedAt?: string;
}

// The match an existing holding is priced from, so editing keeps it.
function matchOf(h: Holding): SymbolMatch | null {
  const src = priceSourceOf(h);
  if (!src) return null;
  const price = h.currentPrice ? Number(h.currentPrice) : null;
  return {
    symbol: h.symbol,
    quoteSymbol: src.quoteSymbol,
    source: src.source,
    name: h.name || h.symbol,
    type: (h.type as SymbolMatch["type"]) ?? "stock",
    currency: h.currency,
    detail: src.source === "tradingview" ? `Bursa Malaysia · ${src.quoteSymbol}` : `Priced from Finnhub · ${src.quoteSymbol}`,
    price,
    changePct: h.dayChangePct != null ? Number(h.dayChangePct) : null,
  };
}

function HoldingModal({
  open,
  editing,
  rates,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  editing: Holding | null;
  rates: Record<string, number | null>;
  onClose: () => void;
  onSubmit: (values: HoldingSubmit) => Promise<void>;
  onDelete?: () => void;
}) {
  const isMobile = useIsMobile();
  const initial: HoldingFormState = useMemo(
    () => ({
      query: editing?.symbol ?? "",
      name: editing?.name ?? "",
      currency: editing?.currency ?? "USD",
      type: editing?.type ?? "etf",
      quantity: editing ? String(Number(editing.quantity)) : "",
      avgCostPrice: editing ? String(Number(editing.avgCostPrice)) : "",
      manualPrice: editing && !isAutoPriceable(editing) && editing.currentPrice ? String(Number(editing.currentPrice)) : "",
      match: editing ? matchOf(editing) : null,
    }),
    [editing],
  );
  const { state, set, setState } = useFormState<HoldingFormState>(open, initial);
  useEffect(() => {
    if (open) setState(initial);
  }, [open, initial, setState]);
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState<SymbolMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState("");

  // Look the symbol up as it is typed (USD: Finnhub, MYR: TradingView).
  const searchSeq = useRef(0);
  useEffect(() => {
    if (!open) return;
    const q = state.query.trim();
    const canLook = state.currency === "USD" || state.currency === "MYR";
    // Nothing to look up while the picked match is still what the field says.
    if (!canLook || q.length < 2 || (state.match && state.match.symbol === q.toUpperCase())) {
      setResults([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      const found = await searchSymbols(q, state.currency);
      if (seq !== searchSeq.current) return;
      setResults(found);
      setSearched(q);
      setSearching(false);
    }, 450);
    return () => clearTimeout(t);
  }, [open, state.query, state.currency, state.match]);

  const pick = (m: SymbolMatch) => {
    setState((s) => ({
      ...s,
      match: m,
      query: m.symbol,
      name: m.name,
      type: m.type,
      currency: m.currency,
      manualPrice: "",
    }));
    setResults([]);
  };

  const onQuery = (v: string) =>
    setState((s) => ({
      ...s,
      query: v,
      // Typing a different symbol drops the match it was priced from.
      match: s.match && s.match.symbol === v.trim().toUpperCase() ? s.match : null,
    }));

  const onCurrency = (c: string) => setState((s) => ({ ...s, currency: c, match: null }));

  const units = Number(state.quantity) || 0;
  const avg = Number(state.avgCostPrice) || 0;
  const priceNow = state.match?.price ?? (Number(state.manualPrice) || 0);
  const cost = units * avg;
  const worth = units * priceNow;
  const rate = rates[state.currency] ?? null;
  const showSummary = units > 0 && avg > 0;

  const submit = async () => {
    const symbol = (state.match?.symbol ?? state.query).trim().toUpperCase();
    if (!symbol || !state.quantity || !state.avgCostPrice) {
      message.error("Symbol, units and avg cost price are required");
      return;
    }
    const m = state.match;
    const original = editing ? matchOf(editing) : null;
    const matchChanged = m && (!original || original.quoteSymbol !== m.quoteSymbol || original.source !== m.source);
    const values: HoldingSubmit = {
      symbol,
      name: state.name.trim() || null,
      type: state.type,
      currency: state.currency,
      quantity: String(state.quantity),
      avgCostPrice: String(state.avgCostPrice),
      priceSource: m?.source ?? null,
      quoteSymbol: m?.quoteSymbol ?? null,
    };
    if (m && m.price != null && (!editing || matchChanged)) {
      values.currentPrice = String(m.price);
      values.dayChangePct = m.changePct != null ? String(m.changePct) : null;
      values.priceUpdatedAt = new Date().toISOString();
    } else if (!m && state.manualPrice && Number(state.manualPrice) > 0) {
      const before = editing?.currentPrice ? Number(editing.currentPrice) : null;
      if (before !== Number(state.manualPrice) || (editing && isAutoPriceable(editing))) {
        values.currentPrice = String(Number(state.manualPrice));
        values.dayChangePct = null;
        values.priceUpdatedAt = new Date().toISOString();
      }
    }
    setSaving(true);
    try {
      await onSubmit(values);
    } finally {
      setSaving(false);
    }
  };

  const q = state.query.trim();
  const canLook = state.currency === "USD" || state.currency === "MYR";
  const notFound =
    !state.match && canLook && !searching && q.length >= 2 && searched === q && results.length === 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit Holding" : "Add Holding"}
      icon={editing ? "pencil" : "plus"}
      fullscreen
    >
      <FormBody>
        <Field label="Currency" required>
          <Segmented
            value={state.currency}
            onChange={onCurrency}
            options={CUR_OPTS.map((c) => ({ value: c, label: c }))}
          />
        </Field>

        <Field label="Symbol" required>
          <span className="fld" style={{ position: "relative" }}>
            <input
              className="fld-input"
              style={{ paddingRight: 38 }}
              value={state.query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder={state.currency === "MYR" ? "e.g. maybank, setia or 8664" : state.currency === "USD" ? "e.g. VGT or BTC" : "e.g. D05"}
              autoFocus={!editing && !isMobile}
              autoCapitalize="characters"
              autoComplete="off"
              aria-label="Symbol"
            />
            <SearchOutlined
              aria-hidden="true"
              style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", color: "var(--t3)", pointerEvents: "none" }}
            />
          </span>
          {state.match && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                marginTop: 8,
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid rgba(30,201,138,0.35)",
                background: "rgba(30,201,138,0.08)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {state.match.name} · {state.match.symbol}
                </div>
                <div style={{ fontSize: 12, color: "var(--t3)" }}>{state.match.detail}</div>
              </div>
              {state.match.price != null && (
                <div style={{ textAlign: "right", flex: "0 0 auto" }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>
                    {money(state.match.currency, state.match.price)}
                  </div>
                  {state.match.changePct != null && (
                    <div style={{ fontSize: 11.5, color: state.match.changePct >= 0 ? "var(--pos)" : "var(--neg)" }}>
                      {pct(state.match.changePct, 2)} today
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {!state.match && results.length > 0 && (
            <div style={{ marginTop: 8, border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
              {results.map((r, i) => (
                <button
                  key={r.source + r.quoteSymbol}
                  type="button"
                  onClick={() => pick(r)}
                  style={{
                    display: "flex",
                    width: "100%",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    minHeight: 48,
                    padding: "8px 12px",
                    background: "transparent",
                    border: 0,
                    borderTop: i ? "1px solid var(--line-soft)" : 0,
                    color: "inherit",
                    textAlign: "left",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 13.5, fontWeight: 600, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {r.symbol} · {r.name}
                    </span>
                    <span style={{ display: "block", fontSize: 12, color: "var(--t3)" }}>{r.detail}</span>
                  </span>
                  {r.price != null && (
                    <span style={{ fontSize: 13, color: "var(--t2)", fontVariantNumeric: "tabular-nums", flex: "0 0 auto" }}>
                      {money(r.currency, r.price)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
          <div className="field-hint" style={{ marginTop: 6 }}>
            {state.match
              ? state.match.source === "tradingview"
                ? `Found on TradingView. Saved as ${state.match.symbol}; the price updates by itself.`
                : "Found on Finnhub. The price updates by itself."
              : searching
                ? "Looking it up…"
                : notFound
                  ? "Not found. Type the name and price yourself."
                  : !canLook
                    ? "Prices in this currency aren't looked up. Type the name and price yourself."
                    : state.currency === "MYR"
                      ? "Type a name, short name or stock code, then pick the match."
                      : "Type a ticker or name (BTC for Bitcoin), then pick the match."}
          </div>
        </Field>

        <Field label="Name">
          <TextInput
            value={state.name}
            onChange={(v) => set("name", v)}
            placeholder="e.g. Vanguard Information Technology ETF"
          />
        </Field>

        <Field label="Type" required>
          <Segmented value={state.type} onChange={(v) => set("type", v)} options={TYPE_OPTS} />
        </Field>

        <Row>
          <Field label="Units" required>
            <TextInput
              value={state.quantity}
              onChange={(v) => set("quantity", v)}
              placeholder="0"
              inputMode="decimal"
              maxDecimals={6}
            />
          </Field>
          <Field label="Avg Cost Price" required>
            <AmountInput
              value={state.avgCostPrice}
              onChange={(v) => set("avgCostPrice", v)}
              currency={state.currency}
              maxDecimals={4}
            />
          </Field>
        </Row>

        {!state.match && (
          <Field label="Current Price" hint="Change it later in the box on the holding's card.">
            <AmountInput
              value={state.manualPrice}
              onChange={(v) => set("manualPrice", v)}
              currency={state.currency}
              maxDecimals={4}
            />
          </Field>
        )}

        {showSummary && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: "12px 14px",
              borderRadius: 10,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--line-soft)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
              <span style={{ color: "var(--t2)" }}>Cost</span>
              <span style={{ fontWeight: 600, color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>
                {money(state.currency, cost)}
                {state.currency !== "MYR" && rate != null && ` · ≈ RM ${fmt(cost * rate)}`}
              </span>
            </div>
            {priceNow > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
                <span style={{ color: "var(--t2)" }}>Worth now</span>
                <span
                  style={{
                    fontWeight: 600,
                    color: worth - cost < 0 ? "var(--neg)" : "var(--pos)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {money(state.currency, worth)} · {signed(state.currency, worth - cost)}
                </span>
              </div>
            )}
          </div>
        )}
      </FormBody>
      <FormFooter
        primary={editing ? "Save Changes" : "Add Holding"}
        onPrimary={submit}
        onCancel={onClose}
        loading={saving}
        danger={editing ? "Delete" : undefined}
        onDanger={editing ? onDelete : undefined}
        confirm={
          editing
            ? { title: "Delete this holding?", content: `${editing.symbol} will be removed from the portfolio. This can’t be undone.` }
            : undefined
        }
      />
    </Modal>
  );
}

// ─── Deposit / Withdraw ──────────────────────────────────────────────────────
function FlowModal({
  open,
  kind,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  kind: "deposit" | "withdraw";
  editing: Flow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial = useMemo(
    () => ({
      kind: editing?.kind ?? kind,
      amount: editing ? String(Number(editing.amount)) : "",
      date: editing?.date ?? dayjs().format("YYYY-MM-DD"),
      note: editing?.note ?? "",
    }),
    [editing, kind],
  );
  const { state, set, setState } = useFormState(open, initial);
  useEffect(() => {
    if (open) setState(initial);
  }, [open, initial, setState]);
  const [saving, setSaving] = useState(false);
  const wd = state.kind === "withdraw";

  const submit = async () => {
    const amount = Number(state.amount);
    if (!amount || amount <= 0 || !state.date) {
      message.error("Amount and date are required");
      return;
    }
    setSaving(true);
    try {
      const body = { kind: state.kind, amount: String(amount), date: state.date, note: state.note.trim() };
      if (editing) await api.put(`/investment-flows/${editing.id}`, body);
      else await api.post("/investment-flows", body);
      message.success(editing ? "Saved" : wd ? "Withdrawal added" : "Deposit added");
      onSaved();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    try {
      await api.delete(`/investment-flows/${editing.id}`);
      message.success("Removed");
      onSaved();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? (wd ? "Edit Withdrawal" : "Edit Deposit") : wd ? "Withdraw" : "Deposit"}
      icon={editing ? "pencil" : "plus"}
      fullscreen
    >
      <FormBody>
        <Field label="Type">
          <Segmented
            value={state.kind}
            onChange={(v) => set("kind", v)}
            options={[
              { value: "deposit", label: "Deposit" },
              { value: "withdraw", label: "Withdraw" },
            ]}
          />
        </Field>
        <Row>
          <Field label="Amount" required>
            <AmountInput value={state.amount} onChange={(v) => set("amount", v)} currency="MYR" />
          </Field>
          <Field label="Date" required>
            <DateInput value={state.date} onChange={(v) => set("date", v)} />
          </Field>
        </Row>
        <Field label="Note">
          <TextInput
            value={state.note}
            onChange={(v) => set("note", v)}
            placeholder={wd ? "e.g. Moved to savings" : "e.g. Monthly top-up"}
          />
        </Field>
      </FormBody>
      <FormFooter
        primary={editing ? "Save Changes" : wd ? "Add Withdrawal" : "Add Deposit"}
        onPrimary={submit}
        onCancel={onClose}
        loading={saving}
        danger={editing ? "Delete" : undefined}
        onDanger={editing ? remove : undefined}
        confirm={
          editing
            ? {
                title: `Delete this ${wd ? "withdrawal" : "deposit"}?`,
                content: `RM ${fmt(Number(editing.amount))} on ${dayjs(editing.date).format("D MMM YYYY")} will be removed. This can’t be undone.`,
              }
            : undefined
        }
      />
    </Modal>
  );
}

// ─── Cash at broker ──────────────────────────────────────────────────────────
function CashModal({
  open,
  amount,
  asOf,
  onClose,
  onSaved,
}: {
  open: boolean;
  amount: number;
  asOf: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial = useMemo(
    () => ({ amount: amount ? String(amount) : "", asOf: dayjs().format("YYYY-MM-DD") }),
    [amount],
  );
  const { state, set, setState } = useFormState(open, initial);
  useEffect(() => {
    if (open) setState(initial);
  }, [open, initial, setState]);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const n = state.amount === "" ? 0 : Number(state.amount);
    if (Number.isNaN(n) || n < 0) {
      message.error("Type the cash amount");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/settings/${CASH_KEY}`, { value: String(n) });
      await api.put(`/settings/${CASH_DATE_KEY}`, { value: state.asOf });
      message.success("Cash at broker saved");
      onSaved();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Cash at broker" icon="pencil" fullscreen>
      <FormBody>
        <div className="field-hint" style={{ margin: 0 }}>
          Money sitting in your broker accounts that isn’t in any holding yet, like a deposit you haven’t
          invested or dividends paid as cash. Check your broker app and type it here.
          {asOf && ` Last updated ${dayjs(asOf).format("D MMM YYYY")}.`}
        </div>
        <Row>
          <Field label="Cash at Broker" required hint="Cash in USD: type what it is worth in RM today.">
            <AmountInput value={state.amount} onChange={(v) => set("amount", v)} currency="MYR" />
          </Field>
          <Field label="As Of" required>
            <DateInput value={state.asOf} onChange={(v) => set("asOf", v)} />
          </Field>
        </Row>
      </FormBody>
      <FormFooter primary="Save Changes" onPrimary={submit} onCancel={onClose} loading={saving} />
    </Modal>
  );
}

// ─── Allocation ──────────────────────────────────────────────────────────────
interface Slice {
  name: string;
  color: string;
  valueMyr: number;
}

function AllocationPanel({
  title,
  sub,
  slices,
  total,
  centerLabel,
  foot,
}: {
  title: string;
  sub: string;
  slices: Slice[];
  total: number;
  centerLabel: string;
  foot?: string;
}) {
  const data = slices.map((s) => ({ color: s.color, weight: total > 0 ? (s.valueMyr / total) * 100 : 0 }));
  return (
    <div className="panel" style={{ padding: "18px 20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 16 }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--t2)" }}>{title}</span>
        <span style={{ fontSize: 12, color: "var(--t3)" }}>{sub}</span>
      </div>
      <div
        role="img"
        aria-label={`${title}: ${slices.map((s, i) => `${s.name} ${data[i]!.weight.toFixed(1)}%`).join(", ")}`}
        style={{ display: "grid", placeItems: "center", marginBottom: 16 }}
      >
        <Donut size={146} thick={18} data={data}>
          <div>
            <div style={{ color: "var(--t3)", fontSize: 10.5 }}>{centerLabel}</div>
            <div style={{ fontWeight: 700, fontSize: 15, fontVariantNumeric: "tabular-nums" }}>RM {fmt(total)}</div>
          </div>
        </Donut>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {slices.map((s, i) => (
          <div key={s.name} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span style={{ width: 9, height: 9, borderRadius: 2, flexShrink: 0, background: s.color }} />
              <span style={{ color: "var(--t2)" }}>{s.name}</span>
              <span style={{ color: "var(--t3)", fontVariantNumeric: "tabular-nums" }}>{data[i]!.weight.toFixed(1)}%</span>
            </span>
            <span style={{ fontWeight: 600, color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>RM {fmt(s.valueMyr)}</span>
          </div>
        ))}
      </div>
      {foot && (
        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid var(--line-soft)",
            fontSize: 11.5,
            color: "var(--t3)",
            lineHeight: 1.5,
          }}
        >
          {foot}
        </div>
      )}
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────
export default function Investments() {
  // Start from what this tab already loaded, then refresh behind it.
  const [portfolios, setPortfolios] = useState<Portfolio[]>(() => api.peek<Portfolio[]>("/portfolios") ?? []);
  const [flows, setFlows] = useState<Flow[]>(() => api.peek<Flow[]>("/investment-flows") ?? []);
  const [settings, setSettings] = useState<Record<string, string>>(() => api.peek<Record<string, string>>("/settings") ?? {});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>("holdings");
  const [hModalOpen, setHModalOpen] = useState(false);
  // Non-null when the holding modal is editing an existing position.
  const [editingHolding, setEditingHolding] = useState<Holding | null>(null);
  const [flowOpen, setFlowOpen] = useState(false);
  const [flowKind, setFlowKind] = useState<"deposit" | "withdraw">("deposit");
  const [editingFlow, setEditingFlow] = useState<Flow | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [rates, setRates] = useState<Record<string, number | null>>(() =>
    peekRatesToMYR([...portfolios.flatMap((p) => p.holdings.map((h) => h.currency)), "USD"]),
  );
  // Re-render the whole page when amounts are hidden or shown.
  useAmountsHidden();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const location = useLocation();
  // `/investments/new` routes to this page too — open the Add Holding form
  // automatically and navigate back to `/investments` on close.
  const wantsNew = location.pathname.endsWith("/investments/new");

  useEffect(() => {
    if (wantsNew) {
      setEditingHolding(null);
      setHModalOpen(true);
    } else {
      setHModalOpen(false);
    }
  }, [wantsNew]);

  const openAddHolding = () => {
    setEditingHolding(null);
    setHModalOpen(true);
  };
  const openEditHolding = (h: Holding) => {
    setEditingHolding(h);
    setHModalOpen(true);
  };
  const closeHoldingModal = () => {
    setHModalOpen(false);
    setEditingHolding(null);
    if (wantsNew) navigate("/investments", { replace: true });
  };
  const openFlow = (kind: "deposit" | "withdraw", f: Flow | null = null) => {
    setFlowKind(kind);
    setEditingFlow(f);
    setFlowOpen(true);
  };
  const closeFlow = () => {
    setFlowOpen(false);
    setEditingFlow(null);
  };

  // FAB: a deposit on the Deposits tab, else a holding (full-screen on mobile).
  useFabAction(() => {
    if (tab === "deposits") openFlow("deposit");
    else if (isMobile) navigate("/investments/new");
    else openAddHolding();
  });

  const holdings = useMemo(() => portfolios.flatMap((p) => p.holdings), [portfolios]);

  const loadPortfolios = () =>
    api.get<Portfolio[]>("/portfolios").then((data) => {
      setPortfolios(data);
      return data;
    });
  const loadFlows = () =>
    api
      .get<Flow[]>("/investment-flows")
      .then(setFlows)
      .catch(() => setFlows([]));
  const loadSettings = () =>
    api
      .get<Record<string, string>>("/settings")
      .then(setSettings)
      .catch(() => setSettings({}));

  // Re-fetch FX whenever the currency set changes.
  useEffect(() => {
    if (holdings.length === 0) {
      setRates({});
      return;
    }
    getRatesToMYR([...holdings.map((h) => h.currency), "USD"]).then(setRates);
  }, [holdings]);

  // A fetched price older than an hour is refreshed when the page opens.
  const isStale = (h: Holding) =>
    isAutoPriceable(h) && (!h.priceUpdatedAt || dayjs().diff(dayjs(h.priceUpdatedAt), "minute") >= 60);

  // Fetch prices for these holdings and save them. Returns how many updated.
  const fetchPrices = async (list: Holding[]) => {
    const items = list.flatMap((h) => {
      const src = priceSourceOf(h);
      return src ? [{ h, ...src }] : [];
    });
    if (items.length === 0) return 0;
    const quotes = await getQuotes(items.map(({ source, quoteSymbol }) => ({ source, quoteSymbol })));
    const now = new Date().toISOString();
    let changed = 0;
    await Promise.all(
      items.map(async ({ h, source, quoteSymbol }) => {
        const q = quotes[quoteKey(source, quoteSymbol)];
        if (!q) return;
        await api.put(`/portfolios/${h.portfolioId}/holdings/${h.id}`, {
          currentPrice: String(q.price),
          dayChangePct: q.changePct != null ? String(q.changePct) : null,
          priceUpdatedAt: now,
        });
        changed++;
      }),
    );
    return changed;
  };

  const autoRefresh = async (data: Portfolio[]) => {
    const stale = data.flatMap((p) => p.holdings).filter(isStale);
    if (stale.length === 0) return;
    if ((await fetchPrices(stale)) > 0) loadPortfolios();
  };

  const refreshPrices = async () => {
    setRefreshing(true);
    try {
      const auto = holdings.filter(isAutoPriceable);
      if (auto.length === 0) {
        message.info("No holdings with a price to fetch. Type their prices on the cards.");
        return;
      }
      const n = await fetchPrices(auto);
      if (n === auto.length) message.success("Prices updated");
      else if (n > 0) message.warning(`Updated ${n} of ${auto.length} prices. The rest keep their last price.`);
      else message.warning("No prices updated. The price services didn’t answer; try again later.");
      await loadPortfolios();
    } finally {
      setRefreshing(false);
    }
  };

  const savePrice = async (h: Holding, raw: string) => {
    const val = Number(raw);
    if (!raw || isNaN(val) || val <= 0) return;
    if (h.currentPrice && Number(h.currentPrice) === val) return;
    try {
      await api.put(`/portfolios/${h.portfolioId}/holdings/${h.id}`, {
        currentPrice: String(val),
        dayChangePct: null,
        priceUpdatedAt: new Date().toISOString(),
      });
      message.success("Price updated");
      loadPortfolios();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  useEffect(() => {
    setLoading(true);
    Promise.all([
      loadPortfolios().then((data) => {
        autoRefresh(data);
      }),
      loadFlows(),
      loadSettings(),
    ])
      .catch((e: any) => message.error(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ensureDefaultPortfolio = async (): Promise<string> => {
    if (portfolios.length > 0) return portfolios[0]!.id;
    const p = await api.post<{ id: string }>("/portfolios", {
      name: "My Investments",
      currency: "MYR",
    });
    return p.id;
  };

  const submitHolding = async (values: HoldingSubmit) => {
    try {
      if (editingHolding) {
        await api.put(`/portfolios/${editingHolding.portfolioId}/holdings/${editingHolding.id}`, values);
        message.success("Holding updated");
      } else {
        const pid = await ensureDefaultPortfolio();
        const used = holdings.map((h) => h.color ?? colorFor(h.symbol));
        await api.post(`/portfolios/${pid}/holdings`, { ...values, color: nextColor(used) });
        message.success("Holding added");
      }
      closeHoldingModal();
      loadPortfolios();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const deleteEditingHolding = async () => {
    if (!editingHolding) return;
    try {
      await api.delete(`/portfolios/${editingHolding.portfolioId}/holdings/${editingHolding.id}`);
      message.success("Holding removed");
      closeHoldingModal();
      loadPortfolios();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const enriched = useMemo<EnrichedHolding[]>(() => {
    const items = holdings.map((h) => {
      const units = Number(h.quantity);
      const avgCost = Number(h.avgCostPrice);
      const hasMarketPrice = h.currentPrice != null && Number(h.currentPrice) > 0;
      const price = hasMarketPrice ? Number(h.currentPrice) : avgCost;
      const marketValueNative = units * price;
      const costNative = units * avgCost;
      const gainNative = marketValueNative - costNative;
      const gainPct = costNative > 0 ? (gainNative / costNative) * 100 : 0;
      const rate = rates[h.currency] ?? null;
      return {
        raw: h,
        color: h.color ?? colorFor(h.symbol),
        units,
        avgCost,
        price,
        hasMarketPrice,
        auto: isAutoPriceable(h),
        marketValueNative,
        costNative,
        gainNative,
        gainPct,
        marketValueMyr: rate != null ? marketValueNative * rate : 0,
        costMyr: rate != null ? costNative * rate : 0,
        weight: 0,
        dayChange: h.dayChangePct != null ? Number(h.dayChangePct) : null,
      };
    });
    const totalMyr = items.reduce((s, h) => s + h.marketValueMyr, 0) || 1;
    for (const h of items) h.weight = (h.marketValueMyr / totalMyr) * 100;
    return items.sort((a, b) => b.marketValueMyr - a.marketValueMyr);
  }, [holdings, rates]);

  const totals = useMemo(() => {
    const value = enriched.reduce((s, h) => s + h.marketValueMyr, 0);
    const cost = enriched.reduce((s, h) => s + h.costMyr, 0);
    const gain = value - cost;
    const gainPct = cost > 0 ? (gain / cost) * 100 : 0;
    const fxOk = enriched.every((h) => rates[h.raw.currency] != null);
    return { value, cost, gain, gainPct, fxOk };
  }, [enriched, rates]);

  const deposits = useMemo(() => {
    const deposited = flows.filter((f) => f.kind === "deposit").reduce((s, f) => s + Number(f.amount), 0);
    const withdrawn = flows.filter((f) => f.kind === "withdraw").reduce((s, f) => s + Number(f.amount), 0);
    const cash = Number(settings[CASH_KEY] ?? 0) || 0;
    const net = deposited - withdrawn;
    const profit = totals.value + cash - net;
    return { deposited, withdrawn, cash, cashAsOf: settings[CASH_DATE_KEY] ?? null, net, profit };
  }, [flows, settings, totals.value]);

  const allocation = useMemo(() => {
    const byHolding: Slice[] = enriched.map((h) => ({ name: h.raw.symbol, color: h.color, valueMyr: h.marketValueMyr }));
    const group = (keyOf: (h: EnrichedHolding) => string) => {
      const m = new Map<string, number>();
      for (const h of enriched) m.set(keyOf(h), (m.get(keyOf(h)) ?? 0) + h.marketValueMyr);
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const byType: Slice[] = group((h) => h.raw.type).map(([t, v]) => ({
      name: typeLabel(t),
      color: TYPE_COLORS[t] ?? "#9aa3ad",
      valueMyr: v,
    }));
    const byCur: Slice[] = group((h) => h.raw.currency).map(([c, v], i) => ({
      name: c,
      color: CUR_COLORS[i % CUR_COLORS.length]!,
      valueMyr: v,
    }));
    const foreign = byCur.filter((c) => c.name !== "MYR");
    const rateText = foreign
      .map((c) => (rates[c.name] != null ? `1 ${c.name} = RM ${rates[c.name]!.toFixed(2)}` : null))
      .filter(Boolean)
      .join(", ");
    const curFoot = foreign.length
      ? `${foreign.map((c) => c.name).join(" and ")} holdings are counted at today’s rate${rateText ? `, ${rateText}` : ""}. If ${
          foreign.length === 1 ? "that currency falls" : "those currencies fall"
        } against the ringgit, this part of your portfolio is worth less even when prices don’t move.`
      : undefined;
    return { byHolding, byType, byCur, curFoot };
  }, [enriched, rates]);

  const best = enriched.length > 0 ? enriched.reduce((a, b) => (b.gainPct > a.gainPct ? b : a)) : null;
  const worst = enriched.length > 0 ? enriched.reduce((a, b) => (b.gainPct < a.gainPct ? b : a)) : null;

  // First load: title and buttons stay on screen, the data parts are grey
  // blocks (canvas row 16). A reload after a save keeps what is shown.
  const skeleton = loading && holdings.length === 0;

  const heroPanel = (
    <div className="panel" style={{ padding: "20px 22px", marginBottom: 14 }}>
      <div className="stat-label" style={{ marginBottom: 0 }}>
        Total portfolio value
      </div>
      <div
        style={{
          fontSize: isMobile ? 28 : 32,
          fontWeight: 700,
          letterSpacing: "-0.01em",
          fontVariantNumeric: "tabular-nums",
          margin: "3px 0 14px",
        }}
      >
        {totals.fxOk ? "" : "≈ "}RM {fmt(totals.value)}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <GLPill value={totals.gain} pct={totals.gainPct} />
        <span
          style={{
            color: totals.gain < 0 ? "var(--neg)" : "var(--pos)",
            fontWeight: 600,
            fontSize: 14,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {signed("MYR", totals.gain)}
        </span>
        <span style={{ color: "var(--t3)", fontSize: 12.5 }}>all time</span>
      </div>
    </div>
  );

  const statsPanel = enriched.length > 0 && (
    <div className="panel" style={{ padding: "8px 20px" }}>
      <SummaryRow
        icon={<AppstoreOutlined style={{ color: "var(--t2)" }} />}
        label="Invested cost"
        value={`RM ${fmt(totals.cost)}`}
      />
      {best && (
        <SummaryRow
          icon={<RiseOutlined style={{ color: "var(--pos)" }} />}
          label="Best performer"
          value={`${best.raw.symbol} · ${pct(best.gainPct)}`}
        />
      )}
      {worst && (
        <SummaryRow
          icon={<FallOutlined style={{ color: "var(--neg)" }} />}
          label="Worst performer"
          value={`${worst.raw.symbol} · ${pct(worst.gainPct)}`}
          last
        />
      )}
    </div>
  );

  const cards = enriched.map((h) => (
    <HoldingCard
      key={h.raw.id}
      h={h}
      isMobile={isMobile}
      onClick={() => openEditHolding(h.raw)}
      onSavePrice={!h.auto ? (raw) => savePrice(h.raw, raw) : undefined}
    />
  ));

  const holdingsTab =
    enriched.length === 0 ? (
      <div className="panel">
        <EmptyState emoji="chart_increasing">No investments yet — add your first holding</EmptyState>
      </div>
    ) : isMobile ? (
      <div>
        {heroPanel}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            margin: "2px 2px 10px",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--t2)" }}>Holdings</span>
          <span style={{ fontSize: 11.5, color: "var(--t3)" }}>{enriched.length} positions</span>
        </div>
        {cards}
        {statsPanel}
      </div>
    ) : (
      <div style={{ display: "grid", gridTemplateColumns: "340px minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
        <div>
          {heroPanel}
          {statsPanel}
        </div>
        <div>{cards}</div>
      </div>
    );

  const depositsTab = (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "340px minmax(0, 1fr)",
        gap: isMobile ? 12 : 16,
        alignItems: "start",
      }}
    >
      <div className="panel" style={{ padding: "20px 22px" }}>
        <div className="stat-label" style={{ marginBottom: 0 }}>
          Net deposited
        </div>
        <div
          style={{
            fontSize: isMobile ? 28 : 32,
            fontWeight: 700,
            letterSpacing: "-0.01em",
            fontVariantNumeric: "tabular-nums",
            margin: "3px 0 2px",
          }}
        >
          {deposits.net < 0 ? "− " : ""}RM {fmt(Math.abs(deposits.net))}
        </div>
        <div style={{ fontSize: 12.5, color: "var(--t3)", marginBottom: 6 }}>Money in minus money out, all time</div>
        <SummaryRow label="Deposited" value={`RM ${fmt(deposits.deposited)}`} />
        <SummaryRow label="Withdrawn" value={`${deposits.withdrawn > 0 ? "− " : ""}RM ${fmt(deposits.withdrawn)}`} />
        <SummaryRow
          label="Cash at broker"
          value={`RM ${fmt(deposits.cash)}`}
          action={
            <button
              type="button"
              className={isMobile ? "icon-btn" : "icon-btn sm"}
              aria-label="Edit cash at broker"
              onClick={() => setCashOpen(true)}
            >
              <EditOutlined />
            </button>
          }
        />
        {/* Without any deposits the "profit" would just be the whole value, so wait for them. */}
        <SummaryRow
          label="Profit on what you put in"
          value={flows.length > 0 ? signed("MYR", deposits.profit) : "—"}
          color={flows.length === 0 ? "var(--t3)" : deposits.profit < 0 ? "var(--neg)" : "var(--pos)"}
          last
        />
        <div style={{ fontSize: 11.5, color: "var(--t3)", lineHeight: 1.5, marginTop: 4 }}>
          {flows.length > 0
            ? `Holdings RM ${fmt(totals.value)} + cash RM ${fmt(deposits.cash)} − net deposited RM ${fmt(deposits.net)}.`
            : "Add the money you've put in (and taken out) to see your real profit in ringgit."}
          {deposits.cashAsOf ? ` Cash updated ${dayjs(deposits.cashAsOf).format("D MMM YYYY")}.` : ""}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="btn-ghost"
            style={{ flex: 1, justifyContent: "center", height: isMobile ? 44 : 38 }}
            onClick={() => openFlow("deposit")}
          >
            <PlusOutlined />
            Deposit
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ flex: 1, justifyContent: "center", height: isMobile ? 44 : 38 }}
            onClick={() => openFlow("withdraw")}
          >
            Withdraw
          </button>
        </div>
      </div>

      <div className="panel" style={{ padding: isMobile ? "14px 16px 4px" : "18px 22px 6px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--t2)" }}>History</span>
          <span style={{ fontSize: 12, color: "var(--t3)" }}>
            {flows.length} {flows.length === 1 ? "entry" : "entries"}
          </span>
        </div>
        {flows.length === 0 ? (
          <div style={{ padding: "18px 0 16px", fontSize: 13, color: "var(--t3)", borderTop: "1px solid var(--line-soft)" }}>
            No deposits yet. Add each time you put money into your broker or take it out, in RM.
          </div>
        ) : (
          flows.map((f) => {
            const wd = f.kind === "withdraw";
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => openFlow(f.kind, f)}
                style={{
                  display: "flex",
                  width: "100%",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "11px 0",
                  minHeight: 52,
                  background: "transparent",
                  border: 0,
                  borderTop: "1px solid var(--line-soft)",
                  color: "inherit",
                  textAlign: "left",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 14, color: "var(--t1)" }}>{wd ? "Withdraw" : "Deposit"}</span>
                  <span style={{ display: "block", fontSize: 12, color: "var(--t3)" }}>
                    {dayjs(f.date).format("D MMM YYYY")}
                    {f.note ? ` · ${f.note}` : ""}
                  </span>
                </span>
                <span
                  style={{
                    fontSize: 14.5,
                    fontWeight: 600,
                    color: wd ? "var(--t1)" : "var(--pos)",
                    fontVariantNumeric: "tabular-nums",
                    flex: "0 0 auto",
                  }}
                >
                  {wd ? "− " : "+ "}RM {fmt(Number(f.amount))}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  const allocationTab =
    enriched.length === 0 ? (
      <div className="panel">
        <EmptyState emoji="chart_increasing">Add a holding to see how your money is spread</EmptyState>
      </div>
    ) : (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(3, minmax(0, 1fr))",
          gap: isMobile ? 12 : 16,
          alignItems: "start",
        }}
      >
        <AllocationPanel
          title="By holding"
          sub={`${enriched.length} ${enriched.length === 1 ? "holding" : "holdings"}`}
          slices={allocation.byHolding}
          total={totals.value}
          centerLabel="Value"
        />
        <AllocationPanel
          title="By type"
          sub={`${allocation.byType.length} ${allocation.byType.length === 1 ? "type" : "types"}`}
          slices={allocation.byType}
          total={totals.value}
          centerLabel="Value"
        />
        <AllocationPanel
          title="By currency"
          sub={`${allocation.byCur.length} ${allocation.byCur.length === 1 ? "currency" : "currencies"}`}
          slices={allocation.byCur}
          total={totals.value}
          centerLabel="Value in RM"
          foot={allocation.curFoot}
        />
      </div>
    );

  return (
    <div>
      <div className="titlebar">
        <h1 className="h1" style={{ fontSize: isMobile ? 22 : 26 }}>
          Investments
          <DemoChip />
        </h1>
        <div className="titlebar-actions">
          <PrivacyToggle />
          <button
            className="icon-btn"
            onClick={refreshPrices}
            disabled={refreshing}
            title="Refresh prices"
            aria-label="Refresh prices"
          >
            <ReloadOutlined spin={refreshing} />
          </button>
          {!isMobile && tab !== "deposits" && (
            <button className="btn-primary-emerald" onClick={openAddHolding}>
              <PlusOutlined />
              Add Holding
            </button>
          )}
        </div>
      </div>

      <div style={{ marginBottom: 12, width: isMobile ? "100%" : 420, maxWidth: "100%" }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "holdings", label: "Holdings" },
            { value: "deposits", label: "Deposits" },
            { value: "allocation", label: "Allocation" },
          ]}
        />
      </div>

      {skeleton ? (
        <RailCardsSkeleton isMobile={isMobile} railWidth={340} cards={3} />
      ) : (
        <>
          {tab === "holdings" && holdingsTab}
          {tab === "deposits" && depositsTab}
          {tab === "allocation" && allocationTab}
        </>
      )}

      <HoldingModal
        open={hModalOpen}
        editing={editingHolding}
        rates={rates}
        onClose={closeHoldingModal}
        onSubmit={submitHolding}
        onDelete={deleteEditingHolding}
      />
      <FlowModal
        open={flowOpen}
        kind={flowKind}
        editing={editingFlow}
        onClose={closeFlow}
        onSaved={() => {
          closeFlow();
          loadFlows();
        }}
      />
      <CashModal
        open={cashOpen}
        amount={deposits.cash}
        asOf={deposits.cashAsOf}
        onClose={() => setCashOpen(false)}
        onSaved={() => {
          setCashOpen(false);
          loadSettings();
        }}
      />
    </div>
  );
}
