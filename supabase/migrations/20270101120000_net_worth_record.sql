-- Net worth history: what the user owned and owed on a date they picked.
--
-- Each row is a frozen copy. Later transactions, prices or deleted accounts
-- don't change it, so the lines are kept as text and numbers, not as links to
-- accounts. One row holds the whole record, so a save is one atomic write.

create table if not exists net_worth_record (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  record_date date not null,
  -- Money put into the investments in this record (deposits less
  -- withdrawals), in RM. Null: not recorded, so no profit is shown.
  invested    numeric(19,4),
  -- [{ "group": "bank" | "investments" | "owed" | "nonliquid" | "debts",
  --    "name": "Maybank Savings", "amount": 1234.56 }], amounts in RM.
  -- Debts are positive numbers.
  lines       jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Also the index the list is read by.
  unique (user_id, record_date)
);

alter table net_worth_record enable row level security;

create policy nwr_select on net_worth_record for select using (user_id = auth.uid());
create policy nwr_insert on net_worth_record for insert with check (user_id = auth.uid());
create policy nwr_update on net_worth_record for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy nwr_delete on net_worth_record for delete using (user_id = auth.uid());
