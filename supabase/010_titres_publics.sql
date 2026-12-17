-- 010 : nettoie les intitulés publics (voyages, vie privée) dans la synchro.
-- À lancer une fois dans Supabase (SQL Editor → Run). Ne contient aucune clé.

-- Site public : retire des intitulés les mentions de voyage ou de vie privée.
create or replace function public_text(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(coalesce(t, ''),
    '\s*\([^)]*\m(philippines|paris|vacances|voyage|vol)\M[^)]*\)|\s*(avant|après) (le|son) (départ|retour|vol)\M',
    '', 'gi'))
$$;

-- Remplace tout le calendrier par la liste reçue : [{date, type, title, km, paces}].
create or replace function sync_sessions(k text, rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not sync_ok(k) then raise exception 'clé de synchro invalide'; end if;
  delete from sessions where true;
  insert into sessions (date, type, title, km, paces)
    select date, type, public_text(title), km, public_text(paces) from jsonb_to_recordset(rows)
      as x(date date, type text, title text, km numeric, paces text);
  get diagnostics n = row_count;
  return n;
end $$;

-- Une sortie Strava : recale la sortie de l'appli qui a démarré à ±20 min,
-- sinon l'ajoute. Renvoie 'deja', 'recalee' ou 'ajoutee'.
create or replace function sync_strava_run(k text, r jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare
  sid bigint := (r->>'strava_id')::bigint;
  st timestamptz := (r->>'started_at')::timestamptz;
  en timestamptz := st + make_interval(secs => (r->>'elapsed_s')::int);
  rid uuid;
begin
  if not sync_ok(k) then raise exception 'clé de synchro invalide'; end if;
  if exists (select 1 from runs where strava_id = sid) then return 'deja'; end if;
  select id into rid from runs
    where strava_id is null and status = 'done' and abs(extract(epoch from started_at - st)) < 1200
    order by abs(extract(epoch from started_at - st)) limit 1;
  if rid is null then
    insert into runs (source, status, title, started_at, ended_at, last_at)
      values ('strava', 'done', coalesce(nullif(public_text(r->>'title'), ''), 'Sortie'), st, en, en)
      returning id into rid;
  end if;
  update runs set
    strava_id = sid,
    distance_m = (r->>'distance_m')::numeric,
    moving_s = (r->>'moving_s')::int,
    elapsed_s = (r->>'elapsed_s')::int,
    elev_gain_m = (r->>'elev_gain_m')::numeric,
    avg_hr = (r->>'avg_hr')::int,
    max_hr = (r->>'max_hr')::int,
    avg_cadence = (r->>'avg_cadence')::int,
    calories = (r->>'calories')::int,
    polyline = r->>'polyline',
    splits = r->'splits'
  where id = rid;
  return case when (select source from runs where id = rid) = 'strava' then 'ajoutee' else 'recalee' end;
end $$;


-- Nettoie aussi ce qui est déjà en base.
update sessions set title = public_text(title), paces = public_text(paces);
update runs set title = public_text(title) where title <> public_text(title);
