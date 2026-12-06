-- Controller-Werkstatt: Tabelle für die verschlüsselten Geschäftsdaten.
-- Im Supabase-Dashboard unter "SQL Editor" einfügen und "Run" klicken.
-- Mehrfaches Ausführen schadet nicht.

create table if not exists public.bz_records (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  tbl        text not null,
  iv         text,
  ct         text,
  meta       jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.bz_records enable row level security;

drop policy if exists "bz lesen" on public.bz_records;
drop policy if exists "bz anlegen" on public.bz_records;
drop policy if exists "bz aendern" on public.bz_records;
drop policy if exists "bz loeschen" on public.bz_records;

create policy "bz lesen" on public.bz_records
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "bz anlegen" on public.bz_records
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "bz aendern" on public.bz_records
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "bz loeschen" on public.bz_records
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.bz_records from anon;
grant select, insert, update, delete on public.bz_records to authenticated;
