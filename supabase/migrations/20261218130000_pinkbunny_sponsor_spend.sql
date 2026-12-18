-- Budget-only charge for payment fee bumps; they do not count toward a client's hourly limit.
create function pinkbunny.sponsor_spend(p_cost bigint, p_budget bigint)
returns text
language plpgsql
set search_path = ''
as $$
declare
  s bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pinkbunny.sponsor_charge'));
  insert into pinkbunny.sponsor_days (day) values ((now() at time zone 'utc')::date) on conflict do nothing;
  select spent into s from pinkbunny.sponsor_days where day = (now() at time zone 'utc')::date for update;
  if s + p_cost > p_budget then
    return 'daily budget spent';
  end if;
  update pinkbunny.sponsor_days set spent = spent + p_cost where day = (now() at time zone 'utc')::date;
  return 'ok';
end;
$$;
revoke all on function pinkbunny.sponsor_spend(bigint, bigint) from public;
grant execute on function pinkbunny.sponsor_spend(bigint, bigint) to pinkbunny_app;
