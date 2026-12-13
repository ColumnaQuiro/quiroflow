-- Lecturas: the app's habits a reading goes with (canvas «Ajustes 8», 13 Dec
-- 2026). The same fixed list as habit_checkins.habit, so the app can offer
-- «Añadir a mis hábitos» under the reading and link each habit back to it.
--
-- Additive: a column with a default, which the code already deployed never
-- names, so it keeps working between the merge and the next release.
alter table public.learn_articles
  add column if not exists habits text[] not null default '{}';

alter table public.learn_articles
  drop constraint if exists learn_articles_habits_check;
alter table public.learn_articles
  add constraint learn_articles_habits_check
  check (habits <@ array['agua', 'estirar', 'respirar', 'postura', 'levantarse', 'otro']::text[]);
