// The income side of the debt service ratio: salary plus other income (rent,
// dividends…), each with the share a bank counts. Kept as one user setting.
export interface OtherIncome {
  name: string;
  amount: number;
  /** Percent of the amount the bank counts, 100 by default. */
  counted: number;
}
export interface DsrIncome {
  salary: number;
  other: OtherIncome[];
}

export const DSR_INCOME_KEY = "dsr_income";
// Before salary and other income were split: one number, now read as salary.
const OLD_INCOME_KEY = "net_monthly_income";

const positive = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** What the user saved, or null when they never set an income. */
export function readDsrIncome(settings: Record<string, string> | undefined): DsrIncome | null {
  const raw = settings?.[DSR_INCOME_KEY];
  if (raw) {
    try {
      const v = JSON.parse(raw) as Partial<DsrIncome>;
      const other = Array.isArray(v.other) ? v.other : [];
      return {
        salary: positive(v.salary),
        other: other.map((o) => ({
          name: String(o.name ?? ""),
          amount: positive(o.amount),
          counted: positive(o.counted) || 100,
        })),
      };
    } catch {
      /* unreadable: fall back to the old number */
    }
  }
  const old = positive(settings?.[OLD_INCOME_KEY]);
  return old ? { salary: old, other: [] } : null;
}

export function countedIncome(income: DsrIncome): number {
  return income.other.reduce((sum, o) => sum + (o.amount * o.counted) / 100, income.salary);
}
