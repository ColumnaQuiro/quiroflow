-- Settings > VeriFactu > "QuiroFlow envía por ti": the signed representation
-- document (Anexo I of the Resolución of 18 Dec 2024, BOE-A-2024-27600) now
-- goes through a review with three outcomes, recorded on the delegation:
--
--   in review   a document is uploaded, with the signer's DNI, and neither
--               accepted nor returned yet
--   confirmed   accepted_at / accepted_by, as before: a QuiroFlow owner says it
--               has been checked. No hand countersignature: the confirmation
--               recorded here (who and when) is the platform's acceptance.
--   returned    returned_at / returned_by / return_reason: a QuiroFlow owner
--               sends it back with a reason, and the clinic uploads again.
--
-- The document itself asks for "copia del DNI" of the person who signs, so the
-- DNI is kept beside it. Both are service role only, like the document: the
-- table has no policy (20260928163012), and the audit trail redacts every
-- column whose name ends in base64.

alter table verifactu_delegations
  add column signer_name text check (char_length(signer_name) <= 200),
  add column signer_nif text check (char_length(signer_nif) <= 20),
  add column signer_id_base64 text,
  add column signer_id_name text,
  add column signer_id_mime text,
  add column returned_at timestamptz,
  add column returned_by uuid,
  add column return_reason text check (char_length(return_reason) <= 1000);

comment on column verifactu_delegations.returned_at is
  'When a QuiroFlow owner sent the signed document back to the clinic, with return_reason. Cleared when the clinic uploads a new one.';

-- Two new alerts, sent once each (server/utils/verifactuAlerts.ts):
--   kind 'delegation', key 'upload-reminder:<since>' -- QuiroFlow was chosen
--     (or the document returned) three days ago and nothing is uploaded yet;
--     to the clinic's owners.
--   kind 'delegation', key 'review:<uploaded_at>' -- a document has waited
--     more than two working days for QuiroFlow; to the platform's owners.
alter table verifactu_alerts drop constraint verifactu_alerts_kind_check;
alter table verifactu_alerts add constraint verifactu_alerts_kind_check
  check (kind in ('record', 'certificate', 'delegation'));
