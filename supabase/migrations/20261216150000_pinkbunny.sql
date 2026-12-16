-- Hosted anchor and relayer state. The schema is not exposed by the Supabase Data API.
create schema if not exists pinkbunny;
revoke all on schema pinkbunny from public;

create table pinkbunny.challenges (
  hash text primary key,
  expires_at timestamptz not null
);

create table pinkbunny.withdrawals (
  id text primary key,
  account text not null,
  memo text not null unique,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index withdrawals_account on pinkbunny.withdrawals (account);

create table pinkbunny.cursors (
  key text primary key,
  cursor text not null
);

create table pinkbunny.relayed (
  key text primary key,
  at timestamptz not null default now()
);

create table pinkbunny.sponsor_hits (
  client text not null,
  at timestamptz not null default now()
);
create index sponsor_hits_client_at on pinkbunny.sponsor_hits (client, at);

create table pinkbunny.sponsor_days (
  day date primary key,
  spent bigint not null default 0
);

alter table pinkbunny.challenges enable row level security;
alter table pinkbunny.withdrawals enable row level security;
alter table pinkbunny.cursors enable row level security;
alter table pinkbunny.relayed enable row level security;
alter table pinkbunny.sponsor_hits enable row level security;
alter table pinkbunny.sponsor_days enable row level security;

-- Checks the client's hourly count and the day's budget, then records the spend. Serialized by a lock.
create function pinkbunny.sponsor_charge(p_client text, p_cost bigint, p_per_hour int, p_budget bigint)
returns text
language plpgsql
set search_path = ''
as $$
declare
  n int;
  s bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pinkbunny.sponsor_charge'));
  delete from pinkbunny.sponsor_hits where at < now() - interval '1 day';
  select count(*) into n from pinkbunny.sponsor_hits where client = p_client and at > now() - interval '1 hour';
  if n >= p_per_hour then
    return 'rate limited';
  end if;
  insert into pinkbunny.sponsor_days (day) values ((now() at time zone 'utc')::date) on conflict do nothing;
  select spent into s from pinkbunny.sponsor_days where day = (now() at time zone 'utc')::date for update;
  if s + p_cost > p_budget then
    return 'daily budget spent';
  end if;
  update pinkbunny.sponsor_days set spent = spent + p_cost where day = (now() at time zone 'utc')::date;
  insert into pinkbunny.sponsor_hits (client) values (p_client);
  return 'ok';
end;
$$;
revoke all on function pinkbunny.sponsor_charge(text, bigint, int, bigint) from public;
