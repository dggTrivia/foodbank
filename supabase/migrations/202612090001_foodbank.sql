begin;

create table public.foodbank_entries (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('recipe', 'staple', 'plan', 'trip', 'item')),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  revision integer not null default 1 check (revision > 0)
);

create index foodbank_entries_owner on public.foodbank_entries (owner_id, id);
create unique index foodbank_recipe_source
  on public.foodbank_entries (owner_id, (data->>'sourceKey'))
  where kind = 'recipe' and coalesce(data->>'sourceKey', '') <> '';

alter table public.foodbank_entries enable row level security;
revoke all on public.foodbank_entries from public, anon, authenticated;
grant select, insert, delete on public.foodbank_entries to authenticated;
grant update (data, revision) on public.foodbank_entries to authenticated;

create policy foodbank_owner_select on public.foodbank_entries for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy foodbank_owner_insert on public.foodbank_entries for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy foodbank_owner_update on public.foodbank_entries for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy foodbank_owner_delete on public.foodbank_entries for delete to authenticated
  using ((select auth.uid()) = owner_id);

commit;
