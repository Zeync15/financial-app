-- Recurring transactions: post by the user's local date, not the server's.
--
-- `run_due_recurring()` compared against `current_date`, which is UTC on
-- Supabase. For a user in Malaysia (UTC+8) an item due on the 1st didn't post
-- until 08:00 local time on the 1st. The client now passes its own local date.
--
-- The client's date is capped at UTC today + 1 day: no time zone is more than
-- 14 hours ahead of UTC, so a real local date never exceeds that, and a wrong
-- or tampered clock can't post months ahead. Omitting the argument keeps the
-- old behaviour (UTC today).

drop function if exists public.run_due_recurring();

create or replace function public.run_due_recurring(p_today date default null)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  r        recurring_transaction;
  v_today  date := coalesce(least(p_today, current_date + 1), current_date);
  v_next   date;
  v_posted integer := 0;
begin
  for r in
    select * from recurring_transaction
    where user_id = auth.uid() and is_active
    -- Lock each rule so two runs at once (two tabs, phone + laptop) can't both
    -- post the same month: the second waits and then sees the advanced cursor.
    for update
  loop
    v_next := r.next_run_date;
    while v_next <= v_today
          and (r.end_date is null or v_next <= r.end_date)
    loop
      perform create_transaction(
        r.account_id, r.type, r.amount, v_next,
        r.category_id, r.description, r.notes, null
      );
      v_posted := v_posted + 1;
      -- Advance to the same day-of-month in the following month, clamped.
      v_next := recurring_occurrence(
        (date_trunc('month', v_next) + interval '1 month')::date,
        r.day_of_month
      );
    end loop;

    if v_next <> r.next_run_date then
      update recurring_transaction
        set next_run_date = v_next, updated_at = now()
      where id = r.id;
    end if;
  end loop;

  return v_posted;
end;
$$;

grant execute on function public.run_due_recurring(date) to authenticated;
