-- Ajoute la cible d'un message : la prochaine sortie d'entraînement ou le marathon.
-- À lancer une fois dans Supabase > SQL Editor.
alter table messages add column if not exists target text not null default 'marathon';
alter table messages drop constraint if exists messages_target_check;
alter table messages add constraint messages_target_check check (target in ('marathon', 'training'));
-- Les messages déjà déposés (tests) visent l'entraînement.
update messages set target = 'training' where created_at < '2026-12-17';

-- Objectifs de la séance, affichés face au réel sur la page de suivi.
alter table runs add column if not exists goal_km numeric(5,2);
alter table runs add column if not exists goal_pace_s int check (goal_pace_s between 120 and 900);
alter table runs add column if not exists goal_note text check (char_length(goal_note) <= 200);
