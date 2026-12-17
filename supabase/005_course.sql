-- Objectif Marathon : un message « Sa prochaine course » est lié à la date de cette course.
-- À coller dans Supabase > SQL Editor > Run, AVANT la mise en ligne de la nouvelle page.
alter table messages add column if not exists race_date date;
-- Les messages « marathon » déjà déposés restent pour le marathon.
update messages set race_date = '2027-05-09' where target = 'marathon' and race_date is null;
