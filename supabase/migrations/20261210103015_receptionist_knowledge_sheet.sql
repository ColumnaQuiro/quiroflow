-- "Lo que sabe" becomes a sheet of fixed sections (La clínica, Qué tratamos,
-- Primera visita...) instead of free cards: utils/receptionistKnowledge.ts.
--
-- A column of its own rather than a new shape inside `knowledge`, because
-- between this migration and the release that reads it the code already in
-- production keeps reading `knowledge` as a list of cards. It still can: each
-- save of the sheet also writes `knowledge` as the cards the sheet renders
-- to, so a rollback finds what the clinic last saved.
--
-- Null until a clinic saves the sheet for the first time. Until then its old
-- cards are read into a sheet in code (sheetFromCards), each into the section
-- it is about and the rest under "Otras preguntas", so nothing is lost and
-- nothing has to be rewritten here.
--
-- The table already has its audit trigger and two-factor policy
-- (20261101074218_audit_receptionist_settings.sql); a new column is covered
-- by both.
alter table public.receptionist_config add column if not exists knowledge_sheet jsonb;

comment on column public.receptionist_config.knowledge_sheet is
  'The receptionist''s knowledge as a sheet of sections (utils/receptionistKnowledge.ts). Null: read from the old cards in `knowledge`.';
