-- Objectif Marathon : pronostics des proches sur son temps final, pour chaque course.
-- À coller dans Supabase > SQL Editor > Run.
create table if not exists predictions (
  id bigint generated always as identity primary key,
  race_date date not null,
  name text not null check (char_length(name) between 1 and 40),
  guess_s int not null check (guess_s between 600 and 36000),
  created_at timestamptz not null default now()
);
create index if not exists predictions_date on predictions (race_date);
alter table predictions enable row level security;
-- Pronostic possible pour une course à venir, tant qu'aucune sortie n'a démarré ce jour-là.
drop policy if exists "proches pronostiquent" on predictions;
create policy "proches pronostiquent" on predictions for insert to anon with check (
  race_date >= (now() at time zone 'Europe/Paris')::date
  and exists (select 1 from sessions where date = race_date and type = 'Course')
  and not exists (select 1 from runs where (started_at at time zone 'Europe/Paris')::date = race_date)
);
grant insert on predictions to anon;

-- Lecture : avant la course, seulement les prénoms (pas de copie des temps) ;
-- après, le classement avec le temps réel (temps écoulé de la sortie du jour).
create or replace function race_board(d date)
returns table (name text, guess_s int, final_s int, diff_s int)
language sql stable security definer set search_path = public as $$
  with fin as (
    select coalesce(elapsed_s, extract(epoch from ended_at - started_at)::int) as s
    from runs where status = 'done' and (started_at at time zone 'Europe/Paris')::date = d
    order by distance_m desc limit 1
  )
  select p.name,
         case when (select s from fin) is null then null else p.guess_s end,
         (select s from fin),
         case when (select s from fin) is null then null else abs(p.guess_s - (select s from fin)) end
  from predictions p where p.race_date = d
  order by 4 nulls last, p.created_at
$$;
grant execute on function race_board(date) to anon;
