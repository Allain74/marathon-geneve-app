-- Schéma Supabase de l'appli « Objectif Marathon ».
-- À coller une fois dans Supabase > SQL Editor > New query, puis Run.
-- Remplacer CHANGE-MOI par une phrase secrète (la « clé coureur ») avant de lancer.

create extension if not exists pgcrypto;

-- Clé secrète du coureur : seule l'appli (qui l'envoie dans l'en-tête x-app-key)
-- peut lire les messages et publier la course en direct.
create table if not exists private_config (
  id int primary key default 1 check (id = 1),
  owner_key text not null
);
alter table private_config enable row level security; -- aucune policy : illisible via l'API
insert into private_config (id, owner_key) values (1, 'CHANGE-MOI')
  on conflict (id) do update set owner_key = excluded.owner_key;

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-app-key')
      = (select owner_key from private_config where id = 1),
    false)
$$;
grant execute on function is_owner() to anon;

-- Messages vocaux des proches
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  author text not null check (char_length(author) between 1 and 60),
  km numeric(5,2) not null check (km >= 0 and km <= 43),
  audio_path text not null check (char_length(audio_path) < 200),
  note text check (char_length(note) <= 300),
  target text not null default 'marathon' check (target in ('marathon', 'training'))
);
alter table messages enable row level security;
drop policy if exists "proches deposent" on messages;
create policy "proches deposent" on messages for insert to anon with check (true);
drop policy if exists "coureur lit" on messages;
create policy "coureur lit" on messages for select to anon using (is_owner());
drop policy if exists "coureur supprime" on messages;
create policy "coureur supprime" on messages for delete to anon using (is_owner());

-- Courses (entraînements et marathon), suivies en direct
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'live' check (status in ('live', 'done')),
  title text,
  distance_m numeric not null default 0,
  last_lat double precision,
  last_lng double precision,
  last_at timestamptz,
  goal_km numeric(5,2),
  goal_pace_s int check (goal_pace_s between 120 and 900),
  goal_note text check (char_length(goal_note) <= 200)
);
alter table runs enable row level security;
drop policy if exists "tout le monde suit" on runs;
create policy "tout le monde suit" on runs for select to anon using (true);
drop policy if exists "coureur cree" on runs;
create policy "coureur cree" on runs for insert to anon with check (is_owner());
drop policy if exists "coureur met a jour" on runs;
create policy "coureur met a jour" on runs for update to anon using (is_owner()) with check (is_owner());

-- Points du tracé (un toutes les ~20 s)
create table if not exists run_points (
  id bigint generated always as identity primary key,
  run_id uuid not null references runs(id) on delete cascade,
  t timestamptz not null,
  lat double precision not null,
  lng double precision not null,
  distance_m numeric not null
);
create index if not exists run_points_run_t on run_points (run_id, t);
alter table run_points enable row level security;
drop policy if exists "tout le monde suit le trace" on run_points;
create policy "tout le monde suit le trace" on run_points for select to anon using (true);
drop policy if exists "coureur ajoute des points" on run_points;
create policy "coureur ajoute des points" on run_points for insert to anon with check (is_owner());

-- Stockage des fichiers audio : lecture publique par lien, dépôt anonyme, 10 Mo max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voices', 'voices', true, 10485760,
        array['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "proches deposent un vocal" on storage.objects;
create policy "proches deposent un vocal" on storage.objects for insert to anon
  with check (bucket_id = 'voices');
