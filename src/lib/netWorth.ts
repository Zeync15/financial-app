// What the user owns and owes: today's position, worked out from the accounts,
// holdings, cash at broker, loans and instalments, and the saved records of it
// (net_worth_record). The Dashboard's Net worth card and the history page both
// read `currentPosition`. Non-liquid is what takes time to turn into cash:
// retirement savings (EPF, PRS), homes and cars. It counts in net worth, but the
// history's main number and every percentage are liquid assets only.

export type NetWorthGroup = "bank" | "investments" | "owed" | "nonliquid" | "debts";

/** One account, or one kind of thing, in RM. Debts are positive numbers. */
export interface NetWorthLine {
  group: NetWorthGroup;
  name: string;
  amount: number;
}

export interface NetWorthRecord {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Put into the investments (deposits less withdrawals); null: not recorded. */
  invested: number | null;
  lines: NetWorthLine[];
}

export const NET_WORTH_GROUPS: { id: NetWorthGroup; title: string }[] = [
  { id: "bank", title: "Banking & Cash" },
  { id: "investments", title: "Investments" },
  { id: "owed", title: "Owed to You" },
  { id: "nonliquid", title: "Non-liquid" },
  { id: "debts", title: "Debts" },
];

// user_setting keys, typed on the Investments page.
export const CASH_KEY = "investments.cash_at_broker";
export const CASH_DATE_KEY = "investments.cash_as_of";

/** Cash sitting at the broker, in RM. 0 when not set. */
export const cashAtBroker = (settings: Record<string, string>) => Number(settings[CASH_KEY] ?? 0) || 0;

// The same split as the groups on the Dashboard's Accounts tab. Any type not
// listed is money in hand.
const GROUP_OF_TYPE: Record<string, NetWorthGroup> = {
  investment: "investments",
  unit_trust: "investments",
  fixed_deposit: "investments",
  tabung_haji: "investments",
  gold: "investments",
  retirement: "nonliquid",
  home: "nonliquid",
  car: "nonliquid",
  receivable: "owed",
  credit_card: "debts",
  loan: "debts",
};

/** Accounts money moves in and out of: a home or car can't pay for anything. */
export const canPay = (a: { type: string }) => a.type !== "home" && a.type !== "car";

export const round2 = (n: number) => Math.round(n * 100) / 100;

interface PositionInput {
  accounts: { name: string; type: string; balance: string; isActive: boolean }[];
  portfolios: {
    holdings: { quantity: string; avgCostPrice: string; currentPrice: string | null; currency: string }[];
  }[];
  /** What one unit of each currency is worth in MYR (fxService). */
  rates: Record<string, number | null>;
  loans: { remainingBalance: number }[];
  instalments: { remainingBalance: number }[];
  settings: Record<string, string>;
}

/**
 * Everything owned and owed right now. Accounts count at face value (credit
 * cards and loan accounts as debt); holdings are one line at market price, or
 * cost when there is no price, and at parity when there is no exchange rate.
 * Lines of zero are left out.
 */
export function currentPosition(p: PositionInput): NetWorthLine[] {
  const lines: NetWorthLine[] = [];
  const add = (group: NetWorthGroup, name: string, amount: number) => {
    const n = round2(amount);
    if (n !== 0) lines.push({ group, name, amount: n });
  };
  for (const a of p.accounts) {
    if (!a.isActive) continue;
    const group = GROUP_OF_TYPE[a.type] ?? "bank";
    const balance = Number(a.balance);
    add(group, a.name, group === "debts" ? Math.abs(balance) : balance);
  }
  add(
    "investments",
    "Holdings",
    p.portfolios
      .flatMap((pf) => pf.holdings)
      .reduce(
        (s, h) => s + Number(h.quantity) * Number(h.currentPrice ?? h.avgCostPrice) * (p.rates[h.currency] ?? 1),
        0,
      ),
  );
  add("investments", "Cash at broker", cashAtBroker(p.settings));
  add("debts", "Loans", p.loans.reduce((s, l) => s + l.remainingBalance, 0));
  add("debts", "Instalments", p.instalments.reduce((s, l) => s + l.remainingBalance, 0));
  return lines;
}

/**
 * What went into the investments above, for a new record: the deposits less
 * withdrawals typed on the Investments page, plus the balance of investment
 * accounts kept on the Dashboard (fixed deposit, ASB, gold…). The app doesn't
 * know what those cost, so they count as put in and add no profit. Null when
 * no deposit was ever typed.
 */
export function currentInvested(
  flows: { kind: string; amount: string }[],
  accounts: PositionInput["accounts"],
): number | null {
  if (!flows.length) return null;
  const net = flows.reduce((s, f) => s + (f.kind === "withdraw" ? -1 : 1) * Number(f.amount), 0);
  const kept = accounts
    .filter((a) => a.isActive && GROUP_OF_TYPE[a.type] === "investments")
    .reduce((s, a) => s + Number(a.balance), 0);
  return round2(net + kept);
}

export const groupTotal = (lines: NetWorthLine[], group: NetWorthGroup) =>
  round2(lines.reduce((s, l) => s + (l.group === group ? l.amount : 0), 0));

export const debtsOf = (lines: NetWorthLine[]) => groupTotal(lines, "debts");

/** Total assets, liquid and not: everything but the debts. */
export const assetsOf = (lines: NetWorthLine[]) =>
  round2(lines.reduce((s, l) => s + (l.group === "debts" ? 0 : l.amount), 0));

/** What the history compares: assets without the non-liquid ones. */
export const liquidOf = (lines: NetWorthLine[]) => round2(assetsOf(lines) - groupTotal(lines, "nonliquid"));

/** The latest record before a date. `records` is newest first. */
export const recordBefore = (records: NetWorthRecord[], date: string, exceptId?: string) =>
  records.find((r) => r.date < date && r.id !== exceptId) ?? null;

// The non-liquid things listed, to tell whether two lists hold the same ones.
const nonLiquidNames = (lines: NetWorthLine[]) =>
  lines
    .filter((l) => l.group === "nonliquid")
    .map((l) => l.name)
    .sort()
    .join("\n");

/** Whether both list the same non-liquid things: a home added to the list isn't growth. */
export const sameNonLiquid = (a: NetWorthLine[], b: NetWorthLine[]) => nonLiquidNames(a) === nonLiquidNames(b);

/** The records before a date that total assets can be compared with, newest first. */
export const comparableBefore = (records: NetWorthRecord[], lines: NetWorthLine[], date: string) =>
  records.filter((r) => r.date < date && sameNonLiquid(r.lines, lines));

/** "+ 25.57%", or "" when there is nothing to compare with. */
export function pctChange(now: number, was: number): string {
  if (was <= 0) return "";
  return `${now < was ? "−" : "+"} ${Math.abs((now / was - 1) * 100).toFixed(2)}%`;
}
