-- Objectif Marathon : e-mail « Allain vient de partir » aux proches inscrits, seulement pour les courses.
-- Envoi par Brevo (gratuit, 300 e-mails/jour). Avant de lancer :
--   1. remplace CLE-API-BREVO par ta clé API Brevo (Brevo > SMTP & API > Clés API) ;
--   2. remplace TON-EMAIL par l'adresse d'expéditeur validée dans Brevo.
-- Puis colle tout dans Supabase > SQL Editor > Run.

create extension if not exists pg_net;

-- Proches inscrits : ajout public, lecture réservée (aucune policy de lecture).
create table if not exists subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 200),
  name text check (char_length(name) <= 60),
  token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table subscribers enable row level security;
drop policy if exists "proches s'inscrivent" on subscribers;
create policy "proches s'inscrivent" on subscribers for insert to anon with check (true);
grant insert on subscribers to anon;

-- Désinscription par le lien du mail (sans rien révéler d'autre).
create or replace function unsubscribe(t uuid) returns boolean
language sql security definer set search_path = public as $$
  with d as (delete from subscribers where token = t returning 1) select exists (select 1 from d)
$$;
grant execute on function unsubscribe(uuid) to anon;

alter table private_config add column if not exists brevo_key text;
alter table private_config add column if not exists mail_from text;
update private_config set brevo_key = 'CLE-API-BREVO', mail_from = 'TON-EMAIL' where id = 1;

-- Au départ d'une course (pas d'un entraînement) : un e-mail par inscrit.
create or replace function alert_race_start() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cfg private_config;
  s record;
  race text;
  site text := 'https://objectif-marathon.netlify.app/';
begin
  if new.status <> 'live' then return new; end if;
  select title into race from sessions
    where date = (new.started_at at time zone 'Europe/Paris')::date and type = 'Course' limit 1;
  if race is null and new.title = 'Marathon de Genève' then race := new.title; end if;
  if race is null then return new; end if;
  select * into cfg from private_config where id = 1;
  if cfg.brevo_key is null or cfg.brevo_key = 'CLE-API-BREVO' then return new; end if;
  for s in select * from subscribers loop
    perform net.http_post(
      url := 'https://api.brevo.com/v3/smtp/email',
      headers := jsonb_build_object('api-key', cfg.brevo_key, 'Content-Type', 'application/json', 'accept', 'application/json'),
      body := jsonb_build_object(
        'sender', jsonb_build_object('name', 'Objectif Marathon', 'email', cfg.mail_from),
        'to', jsonb_build_array(jsonb_build_object('email', s.email)),
        'subject', 'Allain vient de partir : suivez-le en direct !',
        'htmlContent',
          '<div style="font-family:Arial,sans-serif;font-size:16px;color:#141012">'
          || '<h2 style="color:#d0202f">Allain vient de prendre le départ !</h2>'
          || '<p>' || coalesce(s.name || ', ', '') || 'il vient de partir pour « ' || race || ' ».</p>'
          || '<p>Sa position, son allure, son heure d''arrivée estimée et les points de passage sont en direct ici :</p>'
          || '<p><a href="' || site || '#direct" style="display:inline-block;background:#d0202f;color:#fff;padding:14px 22px;border-radius:12px;text-decoration:none;font-weight:bold">Suivre Allain en direct</a></p>'
          || '<p style="font-size:12px;color:#777">Tu reçois ce mail car tu as demandé à être prévenu des courses d''Allain. '
          || '<a href="' || site || '#stop=' || s.token || '">Ne plus recevoir ces alertes</a>.</p></div>'
      )
    );
  end loop;
  return new;
end $$;

drop trigger if exists runs_alert_race on runs;
create trigger runs_alert_race after insert on runs for each row execute function alert_race_start();
