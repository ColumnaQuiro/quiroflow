-- Pizarra en consulta: a drawing the practitioner makes in the visit, saved as
-- a patient file (components/whiteboard/*).
--
-- Two things a file could not say until now:
--
-- * appointment_id -- which visit it belongs to, so the visit's note can show
--   the drawings made in it. Linked by reference rather than embedded in
--   visit_notes: the mobile app writes only visit_notes.body, and the trigger
--   visit_notes_fields_follow_body nulls `fields` whenever body changes
--   alone, so an image inside the note would be wiped the first time the note
--   was edited on a phone.
--
--   Deliberately NOT a foreign key. With one, patient_files would reference
--   both patients and appointments, and PostgREST would read it as a junction
--   between the two: every existing `patients -> appointments(...)` embed
--   (useAppointmentFacts, invoiceData, satisfactionSurvey, billing/[id], the
--   waitlist) would then find two relationships and fail with PGRST201 --
--   in the release already live, the moment this applies on merge. A visit
--   that is deleted leaves the id pointing at nothing, which costs nothing:
--   it is only ever read as "the files of this visit", and the drawing stays
--   in Archivos.
--
-- * patient_note -- the few words that go with a file shared with the patient
--   ("Lo que vimos hoy: ..."), shown under it in their Documentos. Read by the
--   patient through the existing "patients view own custom patient_files"
--   policy, which already limits them to visibility = 'custom'.
--
-- No new table and no new patient_id column, so merge_patients and
-- anonymize_patient need nothing: both columns travel with the patient_files
-- row they already move or delete. trg_audit_patient_files audits them.

alter table patient_files add column if not exists appointment_id uuid;
alter table patient_files add column if not exists patient_note text;
alter table patient_files add constraint patient_files_patient_note_length check (patient_note is null or char_length(patient_note) <= 2000);

create index if not exists patient_files_appointment_id_idx on patient_files (appointment_id) where appointment_id is not null;
