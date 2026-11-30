-- Investments redesign: where each holding's price comes from, the day's
-- change, and a log of money put into / taken out of investing.
--
-- Cash at broker is kept in user_setting (keys investments.cash_at_broker and
-- investments.cash_as_of), so it needs no table here.

-- Holding types the form offers. The first schema only had stock and etf.
alter type investment_type add value if not exists 'crypto';
alter type investment_type add value if not exists 'bond';
alter type investment_type add value if not exists 'mutual_fund';
alter type investment_type add value if not exists 'reit';

-- Price source per holding ---------------------------------------------------
-- price_source: 'finnhub' (US stocks/ETFs, crypto pairs) or 'tradingview'
-- (Bursa Malaysia). Null: the price is typed by hand, except old USD holdings,
-- which the app still prices from Finnhub by their symbol.
-- quote_symbol: the symbol the source knows it by, e.g. VGT,
-- BINANCE:BTCUSDT, MYX:MAYBANK. Null: use symbol.
alter table holding add column if not exists price_source text
  check (price_source in ('finnhub', 'tradingview'));
alter table holding add column if not exists quote_symbol text;
-- The day's move in percent, saved with each fetched price.
alter table holding add column if not exists day_change_pct numeric(9,4);

-- Deposits and withdrawals ------------------------------------------------------
-- One row per time money went into investing or came out, in RM, for the
-- whole portfolio. It doesn't touch any account balance.
create table if not exists investment_flow (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('deposit', 'withdraw')),
  amount     numeric(19,4) not null check (amount > 0),
  flow_date  date not null,
  note       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists investment_flow_user_date_idx on investment_flow(user_id, flow_date desc);

alter table investment_flow enable row level security;

create policy iflow_select on investment_flow for select using (user_id = auth.uid());
create policy iflow_insert on investment_flow for insert with check (user_id = auth.uid());
create policy iflow_update on investment_flow for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy iflow_delete on investment_flow for delete using (user_id = auth.uid());
