// The demo's sample household, written the first time the demo opens in a
// browser (and again after Start over). Every date is counted from that day,
// never fixed, so the demo always looks current. Account balances come out of
// the same create_transaction copy the app uses, so they agree with the list.
import { calculateSummary } from "@/lib/loanCalculations";
import { firstOccurrenceOnOrAfter, lastOccurrenceForTerm } from "@/lib/recurrence";
import { createTransaction } from "./rpc";
import { DEMO_USER_ID, withDefaults, type Row, type Tables } from "./store";

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// A fixed pseudo-random sequence, so every visitor gets the same kind of month.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// The real categories as on the live site: names, order and colours.
const EXPENSE: [string, string][] = [
  ["Food & Drinks", "#faad14"],
  ["Shopping", "#ff6b6b"],
  ["Car", "#383838"],
  ["Bills & Fees", "#a0d911"],
  ["Transport", "#52c41a"],
  ["Groceries", "#13c2c2"],
  ["Entertainment", "#1677ff"],
  ["Sports & Hobbies", "#fa8c16"],
  ["Healthcare", "#f5222d"],
  ["Beauty", "#f5222d"],
  ["Gifts", "#ee8585"],
  ["Cat", "#000000"],
  ["Travel", "#722ed1"],
  ["Home", "#2f54eb"],
  ["Education", "#1677ff"],
  ["Other", "#b62aac"],
];
const INCOME: [string, string][] = [
  ["Salary", "#1677ff"],
  ["Bonus", "#faad14"],
  ["Allowance", "#1677ff"],
  ["Cash Back", "#1677ff"],
  ["Other", "#1677ff"],
  ["Gifts", "#1677ff"],
  ["Claims", "#1677ff"],
  ["Extra Income", "#1677ff"],
  ["Savings", "#1677ff"],
];

export function seedDemo(db: Tables) {
  // Read here, not at the top: store.ts imports this file, so its exports aren't ready when this one loads.
  const U = DEMO_USER_ID;
  const add = (table: string, row: Row) => {
    const r = withDefaults(table, row);
    db[table]!.push(r);
    return r;
  };
  const now = new Date();
  const today = ymd(now);
  const day = (y: number, m: number, d: number) => {
    const last = new Date(y, m + 1, 0).getDate();
    return ymd(new Date(y, m, Math.min(d, last)));
  };
  const monthsAgo = (n: number, d = now.getDate()) => day(now.getFullYear(), now.getMonth() - n, d);

  // ── categories ──
  const cat: Record<string, string> = {};
  EXPENSE.forEach(([name, color], i) => {
    cat[`e:${name}`] = add("category", { user_id: U, name, color, type: "expense", sort_order: i }).id;
  });
  INCOME.forEach(([name, color], i) => {
    cat[`i:${name}`] = add("category", { user_id: U, name, color, type: "income", sort_order: i }).id;
  });
  const E = (n: string) => cat[`e:${n}`]!;
  const I = (n: string) => cat[`i:${n}`]!;

  // ── accounts (opening balances; the transactions below move them) ──
  const acc = (name: string, type: string, balance: number, institution: string | null = null, currency = "MYR") =>
    add("financial_account", { user_id: U, name, type, balance, institution, currency }).id as string;
  const current = acc("Current Account", "checking", 4200, "Maybank");
  const savings = acc("Savings", "savings", 16800, "CIMB");
  const card = acc("Credit Card", "credit_card", -640, "Public Bank");
  const cash = acc("Cash", "cash", 180);
  const ewallet = acc("E-Wallet", "ewallet", 95);
  acc("USD Account", "foreign_currency", 2350, "Wise", "USD");
  acc("Fixed Deposit", "fixed_deposit", 20000, "Public Bank");

  // ── three months of transactions, oldest first ──
  const rand = rng(20261204);
  const between = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  type Tx = { date: string; account: string; type: string; amount: number; category?: string; description?: string; to?: string };
  const txs: Tx[] = [];
  const startMonth = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  for (let d = new Date(startMonth); ymd(d) <= today; d.setDate(d.getDate() + 1)) {
    const date = ymd(d);
    const dom = d.getDate();
    const dow = d.getDay();
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (dom === Math.min(25, last)) txs.push({ date, account: current, type: "income", amount: 8700, category: I("Salary"), description: "Salary" });
    if (dom === 26) txs.push({ date, account: current, type: "transfer", amount: 1500, to: savings, description: "Monthly savings" });
    if (dom === 3) txs.push({ date, account: current, type: "transfer", amount: 200, to: cash, description: "ATM withdrawal" });
    if (dom === 4) txs.push({ date, account: current, type: "transfer", amount: 100, to: ewallet, description: "E-wallet top up" });
    if (dom === 20) txs.push({ date, account: current, type: "transfer", amount: 2400, to: card, description: "Card payment" });
    if (dom === 5) txs.push({ date, account: current, type: "expense", amount: between(140, 230), category: E("Bills & Fees"), description: "Electricity" });
    if (dom === 7) txs.push({ date, account: current, type: "expense", amount: between(28, 45), category: E("Bills & Fees"), description: "Water" });
    if (dom === 8) txs.push({ date, account: current, type: "expense", amount: 129, category: E("Bills & Fees"), description: "Internet" });
    if (dom === 12) txs.push({ date, account: card, type: "expense", amount: 54.9, category: E("Entertainment"), description: "Streaming plan" });
    if (dom === 15) txs.push({ date, account: card, type: "expense", amount: 416.58, category: E("Shopping"), description: "Phone 0%" });
    if (dom === 28) txs.push({ date, account: card, type: "income", amount: between(12, 28), category: I("Cash Back"), description: "Card cash back" });
    if (dom === 10) txs.push({ date, account: card, type: "expense", amount: between(70, 95), category: E("Cat"), description: "Cat food and litter" });
    if (dow === 6) txs.push({ date, account: card, type: "expense", amount: between(150, 260), category: E("Groceries"), description: pick(["Jaya Grocer", "Lotus's", "AEON"]) });
    if (dom % 9 === 2) txs.push({ date, account: card, type: "expense", amount: between(80, 120), category: E("Car"), description: "Petrol" });
    if (dom % 6 === 1) txs.push({ date, account: ewallet, type: "expense", amount: between(3, 12), category: E("Transport"), description: pick(["Parking", "Toll", "LRT"]) });
    if (dow !== 0 && rand() < 0.75) {
      const cashMeal = rand() < 0.4;
      txs.push({
        date,
        account: cashMeal ? cash : card,
        type: "expense",
        amount: cashMeal ? between(6, 18) : between(15, 65),
        category: E("Food & Drinks"),
        description: cashMeal ? pick(["Nasi lemak", "Mamak", "Economy rice", "Kopi and kuih"]) : pick(["Lunch", "Dinner out", "Coffee", "Dim sum", "Ramen"]),
      });
    }
    if (dom === 17) txs.push({ date, account: card, type: "expense", amount: between(60, 240), category: E("Shopping"), description: pick(["Uniqlo", "Shopee", "IKEA"]) });
    if (dom === 22 && d.getMonth() % 2 === 0) txs.push({ date, account: card, type: "expense", amount: between(40, 90), category: E("Entertainment"), description: "Cinema" });
    if (dom === 14 && d.getMonth() % 3 === 0) txs.push({ date, account: card, type: "expense", amount: between(60, 150), category: E("Healthcare"), description: "Clinic" });
    if (dom === 19 && d.getMonth() % 2 === 1) txs.push({ date, account: card, type: "expense", amount: between(35, 70), category: E("Beauty"), description: "Haircut" });
    if (dom === 11 && d.getMonth() % 2 === 1) txs.push({ date, account: current, type: "expense", amount: between(80, 160), category: E("Sports & Hobbies"), description: "Badminton court" });
  }
  for (const t of txs) {
    createTransaction(db, {
      p_account_id: t.account,
      p_type: t.type,
      p_amount: t.amount,
      p_date: t.date,
      p_category_id: t.category ?? null,
      p_description: t.description ?? null,
      p_notes: null,
      p_transfer_to_id: t.to ?? null,
    });
  }

  // ── budgets ──
  const budget = (category: string, amount: number) =>
    add("budget", { user_id: U, category_id: category, amount, period: "monthly", start_date: monthsAgo(2, 1) });
  budget(E("Food & Drinks"), 1000);
  budget(E("Groceries"), 900);
  budget(E("Car"), 450);
  budget(E("Entertainment"), 150);

  // ── recurring (the next one is due after today, so opening the demo posts nothing twice) ──
  const tomorrow = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const recurring = (account: string, type: string, amount: number, category: string, description: string, dom: number, start: string) =>
    add("recurring_transaction", {
      user_id: U,
      account_id: account,
      category_id: category,
      type,
      amount,
      description,
      day_of_month: dom,
      start_date: start,
      next_run_date: firstOccurrenceOnOrAfter(tomorrow, dom),
    });
  recurring(current, "income", 8700, I("Salary"), "Salary", 25, monthsAgo(14, 1));
  recurring(current, "expense", 129, E("Bills & Fees"), "Internet", 8, monthsAgo(20, 1));
  recurring(card, "expense", 54.9, E("Entertainment"), "Streaming plan", 12, monthsAgo(9, 1));

  // ── instalment: a phone over 12 months at 0%, paid on the 15th from the card ──
  const instStart = monthsAgo(4, 15);
  const instTerm = 12;
  const inst = add("instalment", {
    user_id: U,
    name: "Phone 0%",
    principal: 4999,
    interest_rate: 0,
    loan_term_months: instTerm,
    start_date: instStart,
    payment_day: 15,
    account_id: card,
    category_id: E("Shopping"),
  });
  add("recurring_transaction", {
    user_id: U,
    account_id: card,
    category_id: E("Shopping"),
    type: "expense",
    amount: calculateSummary(4999, 0, instTerm, "fixed", 0).monthlyPayment,
    description: "Phone 0%",
    day_of_month: 15,
    start_date: instStart,
    end_date: lastOccurrenceForTerm(instStart, 15, instTerm),
    next_run_date: firstOccurrenceOnOrAfter(tomorrow, 15),
    source: "instalment",
    instalment_id: inst.id,
  });

  // ── loans ──
  const house = add("loan", {
    user_id: U,
    name: "House loan",
    // Older and smaller than a new mortgage, so the demo's net worth comes out positive.
    principal: 280000,
    interest_rate: 4.15,
    loan_term_months: 360,
    start_date: monthsAgo(120, 1),
    payment_type: "reducing_balance",
    color: "#1677ff",
    kind: "house",
  });
  add("loan_event", { loan_id: house.id, effective_date: monthsAgo(18, 1), type: "extra_payment", amount: 10000, note: "Bonus" });
  add("loan_event", { loan_id: house.id, effective_date: monthsAgo(9, 1), type: "rate_change", amount: 3.95 });
  add("loan", {
    user_id: U,
    name: "Car loan",
    principal: 85000,
    interest_rate: 2.6,
    loan_term_months: 108,
    start_date: monthsAgo(26, 1),
    payment_type: "fixed",
    color: "#fa8c16",
    kind: "car",
  });

  // ── investments (sample prices; none looked up live) ──
  const priced = monthsAgo(0);
  const bursa = add("portfolio", { user_id: U, name: "Bursa", currency: "MYR" });
  const us = add("portfolio", { user_id: U, name: "US ETFs", currency: "USD" });
  const holding = (p: Row, symbol: string, name: string, type: string, quantity: number, cost: number, price: number, color: string) =>
    add("holding", {
      portfolio_id: p.id,
      symbol,
      name,
      type,
      quantity,
      avg_cost_price: cost,
      currency: p.currency,
      current_price: price,
      price_updated_at: `${priced}T09:00:00.000Z`,
      color,
    });
  holding(bursa, "MAYBANK", "Malayan Banking", "stock", 2000, 9.1, 9.85, "#faad14");
  holding(bursa, "TENAGA", "Tenaga Nasional", "stock", 600, 12.4, 13.6, "#13c2c2");
  holding(bursa, "ASB", "Amanah Saham Bumiputera", "mutual_fund", 15000, 1, 1, "#52c41a");
  holding(us, "VOO", "Vanguard S&P 500 ETF", "etf", 12, 430, 545, "#1677ff");
  holding(us, "VGT", "Vanguard Information Technology ETF", "etf", 8, 480, 610, "#722ed1");
  add("investment_flow", { user_id: U, kind: "deposit", amount: 30000, flow_date: monthsAgo(30, 3), note: "Opened the account" });
  add("investment_flow", { user_id: U, kind: "deposit", amount: 12000, flow_date: monthsAgo(14, 3) });
  add("investment_flow", { user_id: U, kind: "deposit", amount: 6000, flow_date: monthsAgo(4, 3) });
  add("investment_flow", { user_id: U, kind: "withdraw", amount: 2500, flow_date: monthsAgo(8, 20), note: "Holiday" });

  // ── retirement (EPF) ──
  const balance = 186540.32;
  const epf = add("financial_account", { user_id: U, name: "EPF", type: "retirement", balance });
  add("retirement_plan", {
    account_id: epf.id,
    user_id: U,
    scheme: "epf",
    birth_date: `${now.getFullYear() - 36}-06-15`,
    contributing: true,
    monthly_salary: 9800,
    employee_rate: 11,
    employer_rate: 12,
    persaraan: Math.round(balance * 0.75 * 100) / 100,
    sejahtera: Math.round(balance * 0.15 * 100) / 100,
    fleksibel: Math.round(balance * 0.1 * 100) / 100,
    balance_as_of: monthsAgo(1, 1),
  });
  [6.3, 5.5, 5.4, 6.1, 5.2].forEach((rate, i) =>
    add("retirement_dividend", { user_id: U, account_id: epf.id, year: now.getFullYear() - 1 - i, rate }),
  );

  // ── home and car: valued by hand now and then ──
  const valued = (name: string, type: string, balance: number, institution: string, on: string) =>
    add("financial_account", { user_id: U, name, type, balance, institution, updated_at: `${on}T04:00:00.000Z` });
  valued("Home, Cheras", "home", 520000, "Condo, 850 sq ft", monthsAgo(4, 2));
  valued("Myvi", "car", 38000, "", monthsAgo(4, 2));

  // ── net worth history: the last four half-year marks, oldest first ──
  const marks: string[] = [];
  for (let y = now.getFullYear() - 3; y <= now.getFullYear(); y++) marks.push(day(y, 0, 1), day(y, 5, 30));
  // Non-liquid and debts were only added later, as they would be by someone starting out.
  const later: Record<number, { group: string; name: string; amount: number }[]> = {
    1: [
      { group: "nonliquid", name: "EPF", amount: 144600 },
      { group: "nonliquid", name: "Home, Cheras", amount: 495000 },
      { group: "nonliquid", name: "Myvi", amount: 45500 },
    ],
    3: [
      { group: "nonliquid", name: "EPF", amount: 172400 },
      { group: "nonliquid", name: "Home, Cheras", amount: 510000 },
      { group: "nonliquid", name: "Myvi", amount: 41000 },
      { group: "debts", name: "Loans", amount: 289600 },
    ],
  };
  // [current account, savings, fixed deposit, holdings, money put into investing]
  const past = [
    [3100, 9200, 10000, 47800, 42000],
    [3650, 11400, 10000, 58900, 48000],
    [2980, 13100, 20000, 66300, 62000],
    [4420, 15600, 20000, 75100, 66000],
  ];
  marks
    .filter((d) => d < today)
    .slice(-4)
    .forEach((record_date, i) => {
      const [checking, save, fixed, holdings, invested] = past[i]! as [number, number, number, number, number];
      add("net_worth_record", {
        user_id: U,
        record_date,
        invested,
        lines: [
          { group: "bank", name: "Current Account", amount: checking },
          { group: "bank", name: "Savings", amount: save },
          { group: "bank", name: "Cash", amount: 150 + i * 20 },
          { group: "investments", name: "Fixed Deposit", amount: fixed },
          { group: "investments", name: "Holdings", amount: holdings },
          ...(later[i] ?? []),
        ],
      });
    });

  // ── settings ──
  add("user_setting", { user_id: U, key: "net_monthly_income", value: "7500" });
  add("user_setting", { user_id: U, key: "investments.cash_at_broker", value: "1250" });
  add("user_setting", { user_id: U, key: "investments.cash_as_of", value: monthsAgo(0, 1) });
}
