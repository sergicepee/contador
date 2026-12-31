create table if not exists public.counter_rooms (
  code text primary key check (length(code) between 1 and 12),
  owner_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.counter_rooms enable row level security;
drop policy if exists "demo rooms read" on public.counter_rooms;
drop policy if exists "demo rooms insert" on public.counter_rooms;
create policy "demo rooms read" on public.counter_rooms for select to anon, authenticated using (true);
create policy "demo rooms insert" on public.counter_rooms for insert to anon, authenticated with check (true);

create table if not exists public.counter_people (
  id uuid primary key default gen_random_uuid(),
  room text not null,
  name text not null,
  a integer not null default 0 check (a >= 0),
  b integer not null default 0 check (b >= 0),
  c integer not null default 0 check (c >= 0),
  d integer not null default 0 check (d >= 0),
  vomits integer not null default 0 check (vomits >= 0),
  updated_at timestamptz not null default now(),
  unique(room, name)
);
alter table public.counter_people add column if not exists d integer not null default 0 check (d >= 0);
alter table public.counter_people add column if not exists vomits integer not null default 0 check (vomits >= 0);
alter table public.counter_people enable row level security;
-- Demo rápida: permite a cualquiera que conozca el código de sala leer/actualizar.
-- No usar para datos sensibles ni salas privadas de alta seguridad.
drop policy if exists "demo read" on public.counter_people;
drop policy if exists "demo insert" on public.counter_people;
drop policy if exists "demo update" on public.counter_people;
drop policy if exists "demo delete" on public.counter_people;
create policy "demo read" on public.counter_people for select to anon, authenticated using (true);
create policy "demo insert" on public.counter_people for insert to anon, authenticated with check (true);
create policy "demo update" on public.counter_people for update to anon, authenticated using (true) with check (true);
create policy "demo delete" on public.counter_people for delete to anon, authenticated using (true);

create table if not exists public.counter_moments (
  id uuid primary key default gen_random_uuid(),
  room text not null references public.counter_rooms(code) on delete cascade,
  person_id uuid not null,
  person_name text not null,
  event_type text not null check (event_type in ('a', 'b', 'c', 'd', 'vomits')),
  image_path text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists counter_moments_room_created_at_idx
  on public.counter_moments (room, created_at desc);
alter table public.counter_moments enable row level security;
drop policy if exists "demo moments read" on public.counter_moments;
drop policy if exists "demo moments insert" on public.counter_moments;
create policy "demo moments read" on public.counter_moments for select to anon, authenticated using (true);
create policy "demo moments insert" on public.counter_moments for insert to anon, authenticated with check (true);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'counter-moments',
  'counter-moments',
  true,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "demo moment uploads" on storage.objects;
create policy "demo moment uploads" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'counter-moments');

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'counter_people'
  ) then
    alter publication supabase_realtime add table public.counter_people;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'counter_moments'
  ) then
    alter publication supabase_realtime add table public.counter_moments;
  end if;
end $$;
