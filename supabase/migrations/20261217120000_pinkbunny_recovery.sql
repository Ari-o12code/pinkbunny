create table pinkbunny.refunds (
  payment_tx text primary key,
  withdrawal_id text,
  to_account text not null,
  amount text not null,
  prepared jsonb,
  refund_tx text,
  created_at timestamptz not null default now()
);

create table pinkbunny.pending_mints (
  tx_hash text primary key,
  source_domain int not null,
  recipient text not null,
  tries int not null default 0,
  created_at timestamptz not null default now()
);

alter table pinkbunny.refunds enable row level security;
alter table pinkbunny.pending_mints enable row level security;

grant select, insert, update, delete on pinkbunny.refunds, pinkbunny.pending_mints to pinkbunny_app;
create policy app_all on pinkbunny.refunds for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.pending_mints for all to pinkbunny_app using (true) with check (true);
