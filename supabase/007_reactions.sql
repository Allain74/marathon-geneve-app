-- Objectif Marathon : réactions 👏 / 🔥 des proches sur chaque sortie.
-- À coller dans Supabase > SQL Editor > Run.
create table if not exists reactions (
  id bigint generated always as identity primary key,
  run_id uuid not null references runs(id) on delete cascade,
  emoji text not null check (emoji in ('clap', 'fire')),
  created_at timestamptz not null default now()
);
create index if not exists reactions_run on reactions (run_id);
alter table reactions enable row level security;
drop policy if exists "tout le monde voit les reactions" on reactions;
create policy "tout le monde voit les reactions" on reactions for select to anon using (true);
drop policy if exists "tout le monde reagit" on reactions;
create policy "tout le monde reagit" on reactions for insert to anon with check (true);
grant select, insert on reactions to anon;
