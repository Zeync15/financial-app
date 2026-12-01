-- Dashboard cash flow: income and expense totals, summed in the database.
--
-- The dashboard used to download the amount of every transaction from the last
-- 12 months (four queries) and add them up in the browser. That was slow, and
-- past 1,000 rows a year PostgREST's row cap silently cut the totals short.
-- This returns the four sums in one round trip.
--
-- The client passes its own local dates (the DB's current_date is UTC).
-- security invoker => RLS applies; only the caller's own transactions count.

create or replace function public.dashboard_cashflow(
  p_month_start date,
  p_month_end   date,
  p_ttm_start   date,
  p_today       date
)
returns table (
  month_income  numeric,
  month_expense numeric,
  ttm_income    numeric,
  ttm_expense   numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(sum(amount) filter (where type = 'income'  and date between p_month_start and p_month_end), 0),
    coalesce(sum(amount) filter (where type = 'expense' and date between p_month_start and p_month_end), 0),
    coalesce(sum(amount) filter (where type = 'income'  and date between p_ttm_start and p_today), 0),
    coalesce(sum(amount) filter (where type = 'expense' and date between p_ttm_start and p_today), 0)
  from transaction
  where type in ('income', 'expense')
    and date between least(p_month_start, p_ttm_start) and greatest(p_month_end, p_today);
$$;

grant execute on function public.dashboard_cashflow(date, date, date, date) to authenticated;
