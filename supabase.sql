create table if not exists public.counter_people (
  id uuid primary key default gen_random_uuid(),
  room text not null,
  name text not null,
  a integer not null default 0 check (a >= 0),
  b integer not null default 0 check (b >= 0),
  c integer not null default 0 check (c >= 0),
  updated_at timestamptz not null default now(),
  unique(room, name)
);
alter table public.counter_people enable row level security;
-- Demo rápida: permite a cualquiera que conozca el código de sala leer/actualizar.
-- No usar para datos sensibles ni salas privadas de alta seguridad.
create policy "demo read" on public.counter_people for select to anon, authenticated using (true);
create policy "demo insert" on public.counter_people for insert to anon, authenticated with check (true);
create policy "demo update" on public.counter_people for update to anon, authenticated using (true) with check (true);
alter publication supabase_realtime add table public.counter_people;
