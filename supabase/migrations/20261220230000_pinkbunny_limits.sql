-- Account opens get their own daily cap and budget, so opening accounts can't use up the mint budget.
alter table pinkbunny.sponsor_days add column accounts_spent bigint not null default 0;

create table pinkbunny.account_opens (
  client text not null,
  at timestamptz not null default now()
);
create index account_opens_client_at on pinkbunny.account_opens (client, at);

create function pinkbunny.sponsor_open(p_client text, p_cost bigint, p_per_day int, p_budget bigint)
returns text
language plpgsql
set search_path = ''
as $$
declare
  n int;
  s bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pinkbunny.sponsor_charge'));
  delete from pinkbunny.account_opens where at < now() - interval '2 days';
  select count(*) into n from pinkbunny.account_opens where client = p_client and at > now() - interval '1 day';
  if n >= p_per_day then
    return 'rate limited';
  end if;
  insert into pinkbunny.sponsor_days (day) values ((now() at time zone 'utc')::date) on conflict do nothing;
  select accounts_spent into s from pinkbunny.sponsor_days where day = (now() at time zone 'utc')::date for update;
  if s + p_cost > p_budget then
    return 'daily budget spent';
  end if;
  update pinkbunny.sponsor_days set accounts_spent = accounts_spent + p_cost where day = (now() at time zone 'utc')::date;
  insert into pinkbunny.account_opens (client) values (p_client);
  return 'ok';
end;
$$;

-- Per-minute request counts shared by every serverless instance.
create table pinkbunny.minute_hits (
  bucket text not null,
  key text not null,
  minute timestamptz not null,
  n int not null default 0,
  primary key (bucket, key, minute)
);

create function pinkbunny.minute_hit(p_bucket text, p_key text, p_max int)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  c int;
begin
  if random() < 0.02 then
    delete from pinkbunny.minute_hits where minute < now() - interval '10 minutes';
  end if;
  insert into pinkbunny.minute_hits (bucket, key, minute, n)
  values (p_bucket, p_key, date_trunc('minute', now()), 1)
  on conflict (bucket, key, minute) do update set n = pinkbunny.minute_hits.n + 1
  returning n into c;
  return c <= p_max;
end;
$$;

-- One instance at a time retries queued mints, at most once per gap, and only when some are waiting.
create function pinkbunny.claim_sweep(p_gap_secs int)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pinkbunny.pending_mints) then
    return false;
  end if;
  insert into pinkbunny.cursors (key, cursor) values ('mint-sweep', '0') on conflict do nothing;
  update pinkbunny.cursors set cursor = extract(epoch from now())::bigint::text
  where key = 'mint-sweep' and cursor::bigint <= extract(epoch from now())::bigint - p_gap_secs;
  return found;
end;
$$;

alter table pinkbunny.account_opens enable row level security;
alter table pinkbunny.minute_hits enable row level security;
grant select, insert, update, delete on pinkbunny.account_opens, pinkbunny.minute_hits to pinkbunny_app;
create policy app_all on pinkbunny.account_opens for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.minute_hits for all to pinkbunny_app using (true) with check (true);

revoke all on function pinkbunny.sponsor_open(text, bigint, int, bigint) from public;
revoke all on function pinkbunny.minute_hit(text, text, int) from public;
revoke all on function pinkbunny.claim_sweep(int) from public;
grant execute on function pinkbunny.sponsor_open(text, bigint, int, bigint) to pinkbunny_app;
grant execute on function pinkbunny.minute_hit(text, text, int) to pinkbunny_app;
grant execute on function pinkbunny.claim_sweep(int) to pinkbunny_app;
