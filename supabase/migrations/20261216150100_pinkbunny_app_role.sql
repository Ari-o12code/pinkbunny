-- Least-privilege role for the hosted functions. Its login and password are set outside the repo.
do $$
begin
  if not exists (select from pg_roles where rolname = 'pinkbunny_app') then
    create role pinkbunny_app nologin;
  end if;
end
$$;

grant usage on schema pinkbunny to pinkbunny_app;
grant select, insert, update, delete on all tables in schema pinkbunny to pinkbunny_app;
grant execute on function pinkbunny.sponsor_charge(text, bigint, int, bigint) to pinkbunny_app;

create policy app_all on pinkbunny.challenges for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.withdrawals for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.cursors for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.relayed for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.sponsor_hits for all to pinkbunny_app using (true) with check (true);
create policy app_all on pinkbunny.sponsor_days for all to pinkbunny_app using (true) with check (true);
