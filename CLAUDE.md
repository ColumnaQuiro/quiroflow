# Working on QuiroFlow

## Git workflow — always branch + PR, never push straight to `main`

`main` is the trunk everything merges into, and a **published GitHub release**
is what ships it to production (**https://app.quiroflow.com**, on AWS since
19 Dec 2026; see "Production runs on AWS" below).
A direct push to `main` puts unreviewed code in the next release with no CI
gate behind it. Because of that:

- **Never commit or push directly to `main`.** Always create a new branch
  (from the latest `main`) for any change, however small.
- **Open a pull request** for every change and let CI run on it. CI
  (`.github/workflows/e2e.yml`) runs a `typecheck` job (preflight), a
  `build` job (the production build), the `mobile` app's, and the browser
  specs in up to four sharded `e2e` jobs. It runs on pull requests and on merge-queue
  entries, never after a merge.
- **Merge through the merge queue** once the PR's own CI is green:
  `gh pr merge <n> --merge` (or "Merge when ready" on GitHub) adds it to the
  queue rather than merging it. The queue builds the PR on top of the latest
  `main` plus whatever is queued ahead of it, runs CI on exactly that, and
  merges only if `ci` passes. **Do not sync a branch with `main` just to
  merge it** — that was the old manual rule, and the queue now does it for
  every PR, in order, without a second round of waiting. A PR the queue
  rejects is taken out and left open; read the failed run (it is listed
  under the PR's checks), fix, and queue it again.
- **Don't queue a PR whose own CI is failing or still running**, and don't
  skip/disable a failing test to force it green — fix the real cause.
- Before opening a PR, run `npm run preflight` **and `npm run build`**
  locally so CI isn't the first place a problem shows up. Both, because
  the typecheck inside `preflight` does not compile templates: it exits 0
  on a tree that cannot build. That is how a stray
  `v-else` shipped — preflight clean, every route 500ing, and the only
  signal was three e2e shards failing on pages unrelated to the
  change. `npm run build` names it outright in about a minute.
  Run preflight **after committing**, then push: a pass records the tree it
  checked, and the pre-push hook skips its own run when the commit being
  pushed is that tree. Run it with uncommitted or untracked files in the
  way and the hook runs it all again. It caches lint and typecheck in
  `node_modules/.cache` (not in CI), but any `.ts`/`.vue` edit still means
  a near-full ~90 s typecheck: everything auto-imports `utils/` and
  `composables/`, so TypeScript rechecks every file that depends on them.
- **The app (`mobile/`) has its own typecheck**, `npm run typecheck:mobile`,
  part of `preflight` and of CI's `mobile` job. The web's leaves `mobile/` out,
  and the app's build passes with a call to a function that no longer exists,
  so taking something out of a shared composable broke the app's screens
  unseen. It needs `npm ci --prefix mobile`; without it preflight says SKIPPED
  and only CI checks it.
- **The browser specs are written for Cypress and run by Playwright.** They
  stay in `cypress/e2e/**/*.cy.ts`, with `cy.` commands;
  `tests/playwright/compat` understands those commands and does the clicks and
  the typing with a real mouse and keyboard, four files at once per machine.
  Since 26 Dec 2026 that is what CI runs: ~35 machine-minutes a pass where
  Cypress took ~110. A command it does not know fails saying so: add it to
  `tests/playwright/compat/cy.ts`, with a case in `layer.cy.ts`. A test that
  passes in one runner only is usually looking too early, or relying on
  Cypress clicking something nobody could click. To run Cypress itself:
  `gh workflow run cypress.yml --ref <branch> -f specs=<file>` (all of them
  without `specs`). Nothing requires it.
- **A PR runs the specs its changes can reach; the merge queue runs all of
  them.** CI's `plan` job (`scripts/e2e-affected.mjs`) puts together two things:
  the pages and server routes each spec used in the last green queue run, and
  what each page and route is made of, followed through imports, component tags
  and auto-imported names. Its summary says which specs and because of which
  file. A migration, a dependency, `nuxt.config.ts`, a stylesheet or code every
  page runs means all of them, and so does anything it cannot tell. A component
  that more than a quarter of the specs meet (a button, a dialog, the menu)
  means two per screen that has it, plus every spec that names a `data-cy` it
  draws; docs, `mobile/` and unit tests alone mean none. So a green PR can still be turned
  down by the queue, for a spec it did not run: read that run, fix, queue again.
  To see it here: `gh run download <queue run> -p 'touches-*' -D touches`, then
  `node scripts/e2e-affected.mjs --base origin/main --touches touches --why`.
  When a spec should have run and did not, fix the rule and add the case to
  `tests/unit/e2e-affected.test.ts`.
- **Do not run the browser specs locally before opening a PR.** CI runs
  them across its shards. Locally it needs a build, a
  `db reset` on the Supabase stack every worktree shares, and a quiet
  machine, and it still fails for reasons that are not the change. Run one
  spec locally only when you are writing it or reproducing a CI failure
  (`npx playwright test <file>`, against the built app on port 3000; the first
  time, `npx playwright install --only-shell chromium`), and otherwise open the
  PR and read the shards' results. Each shard keeps a screenshot of what failed
  in its `playwright-results-N` artifact.
- **CI's e2e shards are computed, not listed.** `scripts/e2e-shard.mjs`
  spreads every spec on disk across the shards by its measured time in
  `tests/playwright/timings.json`, so a new spec or folder runs with no
  workflow edit. (It used to be hand-written folder globs, and a new folder
  belonged to none of them: `cypress/e2e/growth` had two spec files merged that
  CI never ran.) `npm run check:e2e-shards`, part of `preflight`, proves the
  plan covers every spec exactly once. When one shard has become clearly
  slower than the rest, `npm run e2e:timings` refreshes the timings from
  the last green runs; never hand-edit them.
- **Specs share one database with the three running beside them.** Make your
  own clinic (`cy.task('db:createStaffAccount')`) and look only at its rows. A
  spec that calls a `-cron` endpoint acts on every clinic, so
  `scripts/e2e-shard-run.sh` runs those one at a time, after the rest.
- **A test that opens no page is not a browser spec.** One that needs the
  server or the database but no browser goes in `tests/api` (Vitest,
  `npm run test:api`), written with the same `cy.task` / `cy.request` /
  `cy.login`, which `tests/api/support/cy.ts` runs in Node. One that needs
  neither goes in `tests/unit`. The API tests run inside one e2e shard
  (`API_TESTS` in `scripts/e2e-shard.mjs`), before its specs, because they
  need the same app and Supabase it already has up.
- Queuing is a decision, not a reflex: auto-merge is off, and a green PR
  is not a signal to queue it unless someone asked for it to be merged.
- This applies the same way whether the change was requested by a person
  or is something an agent decided to do on its own initiative.

`main` enforces this server-side (the repo is public, so the Free plan
allows it; the older "branch protection is unavailable" note dated from
when it was private). Classic branch protection requires a pull request
and a green `ci` check, and the ruleset **"main: merge queue"** requires
the queue (`gh api repos/{owner}/{repo}/rulesets` to read it). Admins are
exempt from the classic rules, so a direct push by the owner's own token
still lands — the rules above still apply to agents working under it.

The queue lets two batches build at once and merges up to five PRs
together when the newest batch passes (`HEADGREEN`): every run is ~10
jobs against a ceiling of 20 concurrent ones, so building one run per PR
would only queue runners behind each other. A queue entry that has not
reported `ci` within 45 minutes is dropped, which leaves room for a run to
wait for runners first.

## Typechecks and builds queue, one at a time per machine

A typecheck of this project takes about 4.5 GB and a production build is in
the same range. Several sessions, each in its own worktree, used to run them
together: six at once on a 16 GB machine on 13 Nov 2026 swapped it to a
standstill, and a build whose server step takes a minute took fourteen.

`scripts/with-node.sh` now sends `nuxt build`, `nuxt generate` and
`nuxi typecheck` through `scripts/heavy-queue.sh`, which runs one at a time
across every checkout on the machine and prints who it is waiting for.
`npm run preflight` queues its `vue-tsc` there too (since 7 Dec 2026; before
that five parallel preflights took the load to 530 for over an hour), so a
preflight's typecheck can take as long as the queue ahead of it. So a
`[queue] waiting for the heavy check in …` line is the system working, not a
hang: do not kill it and do not start a second copy. `QUIROFLOW_NO_QUEUE=1`
skips the queue for one command; CI never queues.

It only covers checkouts that have the script, so a branch cut before it
merged does not wait and is not waited for until it is synced with `main`.

## Migrations — timestamped filenames, never the next free number

New migrations get a **timestamped** filename, which is what
`supabase migration new <name>` generates:

```
supabase/migrations/20260913104512_whatsapp_webhook_authentication.sql
```

Not `0175_…`. Hand-numbering is what the older files use, and it breaks as
soon as two branches are open at once: both read main, both see `0174` as the
next free number, and both take it. Git reports no conflict, because the
filenames differ, and GitHub calls the PR cleanly mergeable. The break only
appears when someone builds a database:

```
Applying migration 0174_bono_outstanding_from_practicehub.sql...
Applying migration 0174_whatsapp_webhook_authentication.sql...
ERROR: duplicate key value violates unique constraint "schema_migrations_pkey"
Key (version)=(0174) already exists.
```

`supabase db reset` never finishes, so every e2e shard fails and no fresh
environment can be built at all. That happened between #201 and #202; the gaps
at `0126` and `0169` are older numbers claimed and then abandoned.

Two things keep it from happening again:

- **Timestamps can't collide.** They also sort after every existing
  four-digit file, so ordering is unaffected.
- **`npm run check:migrations`** fails on two files sharing a version, and on
  a filename that starts with no version at all. It runs as part of
  `npm run preflight`, so it fires locally and in CI. CI builds each PR from a
  merge commit against *current* main, which is what makes it catch a
  collision introduced by someone else's merge without needing a rebase first.

Existing hand-numbered migrations stay as they are — renaming an applied
migration changes its version and would re-run it.

**A local database behind `migrations/` presents as an application bug, not
as a schema error.** `supabase start` only resumes the existing volume; it
does not apply anything added since, so a long-lived local database drifts
behind the repo every time someone else's migration merges. What you then see
is a feature quietly missing data: PostgREST rejects the whole select when one
column in it does not exist yet, `@supabase/supabase-js` returns
`{ data: null, error }` rather than throwing, and any caller reading
`data ?? []` renders that as "nothing here". One missing column cost a day of
RLS forensics on the patient ledger — the invoices query was the only one
naming `refunds_payment_id`, so charges vanished while the payments settling
them still rendered, which looks exactly like a row-level-security scope
problem and is not one. Before investigating why a query returns nothing,
check the database is current:

```bash
SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run check:migrations-applied
```

`scripts/e2e-local.sh` already does a `db reset` for the same reason, so a
symptom that reproduces in the browser but not under `npm run test:e2e:local`
is this until proven otherwise.

## A new `patient_id` column has to be added to `merge_patients` as well

`patients` is the hub of twenty-three foreign keys and nineteen of them are
`on delete cascade`, so deleting a patient row takes most of the database's
idea of that person with it. That is intended. What is easy to miss is that
**`merge_patients` (`0160_merge_patients.sql`) ends by deleting a row**, and
it is therefore subject to exactly the same cascade:

```sql
-- Nothing points at the duplicate any more, so the cascade has nothing left
-- to take.
delete from patients where id = p_duplicate_id;
```

That comment is only true for the tables listed above it, by hand, one
`update … set patient_id = p_survivor_id` each. A table added to `patients`
later and not added there is silently destroyed by every merge — and a merge
is the one operation whose entire promise is that nothing is lost.

It had already happened twice by 22 Sep 2026. `payments` gained its
`patient_id` after 0160 was written, so merging a duplicate deleted every
payment on it, **reported success, and showed nothing on screen**:

```
payments_before_on_duplicate | 2
merged                       | t
payments_on_survivor_after   | 0
payments_still_anywhere      | 0
```

`facturas` was missing from the list too, but failed loudly instead of
quietly, because `factura_records.factura_id` is `RESTRICT` — so merging
anyone who had ever been handed a factura was impossible rather than
destructive, with a foreign-key error naming a table the front desk has never
heard of. Both are moved now, and a guard before the delete raises rather than
letting payments go.

So: **adding a `patient_id` column is two changes, not one** -- three, if
the table holds anything clinical or personal. The migration that adds it,
the line in `merge_patients` that moves it, and the delete in
`anonymize_patient` (`20261017182107_record_retention.sql`) that removes it
when an owner anonymises a record past its retention period. A table missed
there survives anonymisation with the person's data in it, and nothing on
screen says so. The cheapest way
to check the list is still current:

```sql
select rel.relname,
       case when (select prosrc from pg_proc where proname='merge_patients')
                 ~ ('update ' || rel.relname || ' set') then 'moved' else 'NOT MOVED' end
from pg_constraint con
join pg_class rel on rel.oid = con.conrelid
join pg_class p on p.oid = con.confrelid
where con.contype = 'f' and p.relname = 'patients' and rel.relname <> 'patients';
```

**`facturas.patient_id` is `ON DELETE RESTRICT`, deliberately.** Everything
else keyed to a patient cascades; this one does not, because a factura is a
chain-signed fiscal record under VERI*FACTU and outlives the patient row. It
was `CASCADE` until 22 Sep 2026 and was saved only by `factura_records` being
`RESTRICT` one table further down — a real guarantee, but resting on a second
table's constraint and on the invariant that every factura has a record.
`components/patients/DeleteDialog.vue` refuses before the database is reached
and offers Archive; the constraint is the floor under that, for the paths that
do not go through the dialog.

Moving a factura between two records of the same person is safe:
`factura_huella_input` hashes IDEmisorFactura, NumSerieFactura,
FechaExpedicionFactura, TipoFactura, CuotaTotal, ImporteTotal, the previous
huella and FechaHoraHusoGenRegistro. **The patient is not among them**, so
repointing `patient_id` changes no hashed field and `factura_records` — keyed
by factura and account, not by patient — is not touched at all.

Deleting an `accounts` row is a separate question and nothing in the
application does it: `/api/account/delete.post.ts` removes the *auth user*,
and `patients.user_id` is `on delete set null`, so the clinical record and its
legal retention survive. A hand-run `delete from accounts` on an account
holding facturas is refused — by the `factura_records` append-only trigger, on
the `account_id` cascade — and was before this change too.

## Two-factor login is enforced by the database, one table at a time

Two-factor login (an authenticator-app code after the password; set up per
person in Account Settings, optionally required per clinic in Settings →
Team Members) is Supabase Auth's own TOTP MFA. What makes it more than a
redirect is `20260923174910_two_factor_login.sql`: every table carries a
**restrictive** policy, `"two factor when required"`, that refuses a
password-only (`aal1`) session whenever two-factor applies to that person.
A stolen password used straight against PostgREST gets empty results, not
the clinic's patients.

That migration covered the tables that existed when it ran. **A new table
needs one more line in its own migration**, or a password alone reads it:

```sql
select public.require_two_factor_on('public.my_new_table');
```

`npm run check:rls-two-factor` (part of `preflight`) fails a migration that
enables RLS on a table without it. Security-definer RPCs bypass RLS, so the
restrictive policies do not reach them; `get_my_bootstrap` checks
`mfa_satisfied()` itself, and a new definer RPC that returns clinic data
should too. The staff ones that existed by 28 Dec 2026 were given it in
`20261228220000`, so one restated from an older file loses it: keep the
`if not public.mfa_satisfied()` at the top of its body.

The app side reads `get_my_two_factor_gate()` **before** anything else
(`middleware/account.global.ts`, and `useIdentity` on mobile). Order
matters: under a pending second factor every read comes back empty, and an
empty `team_members` read otherwise means "send them to onboarding" on web
and "claim them as a patient" on mobile.

A clinic that has locked itself out (owner lost their phone, no other
admin) is recovered with the service role: delete the owner's row from
`auth.mfa_factors`, or `update accounts set require_two_factor = false`.
The guard trigger lets both through when there is no `auth.uid()`.

## Patient-side access goes through `patients_i_can_act_for()`

A patient login can act for family members the desk has linked to it
(Ficha › Familia › "Acceso en la app"; `patient_managers`,
`20261106053857_family_accounts.sql`). So "the patient's own rows" is no
longer `patients.user_id = auth.uid()`. It is one of two sets:

- `patients_i_can_act_for()`: visits, booking, money, and the person's details.
- `patients_i_can_see_clinically_for()`: documents, exercises, posture, care
  plan, learn content, habits, pain and messages. An "admin" link (visits and
  payments only) does not reach these.

**A new patient-side policy or RPC uses one of these, never `user_id = auth.uid()`.**
If it uses `user_id = auth.uid()`, it silently excludes every managed family
member. An RPC that resolves "me" takes `p_patient_id uuid default null` and
calls `acting_patient(p_patient_id, p_clinical)`. Null means the login's own
record, which is what older app releases send.

Because the policies now return more than one person's rows, **a patient-side
query must filter by the patient it is showing**. Use `.eq('patient_id', id)`,
where the id is `useFamily().active` (or `useIdentity().patient` /
`usePortalPatient().patient`, which already return the active person).
Without the filter, a parent's screen mixes their children's rows into
their own.

A guardian link lapses at 16 by date of birth, checked at query time; nothing
is stored when it does. One is also made **automatically** when the desk links
a child under 16 to an adult as parent/child under Familia
(`20261111191740_family_access_minors_automatic.sql`): only for a link with
`created_by` set, so the WhatsApp receptionist's links, which have none, never
grant access. Anything that writes `patient_relations` on the desk's behalf
inherits that grant by setting `created_by`. Reads done for someone else go to
`patient_access_log` through `log_family_access`
(`server/utils/familyAccess.ts` on the server).

## A new table has to grant itself to the Data API

Until 30 Oct 2026 Supabase gave every new table in `public` to `anon`,
`authenticated` and `service_role` through the project's default privileges.
From that date it does not: tables that already existed keep their grants,
and **a table or view created afterwards has none**. supabase-js, PostgREST,
every server route and every cron -- `service_role` included -- then get
`permission denied` on it.

**CI cannot see this.** `supabase/seed.sql` runs after the migrations and
grants every table in `public` to all three roles, so a table missing its
grants works locally, passes every spec, and fails only in production. So
each migration that creates a table or view ends with one more line:

```sql
select public.grant_data_api('public.my_new_table');
```

That restores what the defaults gave `authenticated` and `service_role`,
plus usage on any sequence the table owns. `anon` is opt-in --
`grant_data_api('public.my_table', with_anon => true)` -- for the rare table a
signed-out page must reach. Explicit `grant` statements are fine instead (a
view only ever read can stay select-only), as long as both `authenticated`
and `service_role` get one.

`npm run check:table-grants` (part of `preflight`) fails a new migration
that creates a table or view in `public` without either. A table that must
not be reachable through the API at all says why where it is created:
`-- table-grants-ok: my_table: <reason>`.

## An unpaid account is read-only, enforced by the database

A trial that ends with no card is not locked out. It keeps working for a
**grace week** (`TRIAL_GRACE_DAYS` in `utils/billing.ts`), then
`trial-expiry-cron` sets `subscriptions.status = 'locked'`, which means
**read-only**: every screen opens and reads, exports work, and changing
anything is refused. `'canceled'` behaves the same. The same cron emails the
owner before and after the end (`server/utils/trialNotices.ts`) and tells
`signupNotifyEmail` three days before, so somebody can call.

Read-only is a statement trigger on every table, `read_only_while_unpaid`
(`20261120184541_trial_grace_then_read_only.sql`), not an RLS policy: much of
the app writes through SECURITY DEFINER functions, which RLS never reaches. It
refuses staff of a read-only account with `PT423` (HTTP 423, `detail`
`account_read_only`), which `plugins/read-only.client.ts` turns into the
"add a card" dialog. The service role, anon and patients pass untouched, so
crons, webhooks and the patient portal keep working; online bookings
(`source = 'online'`) are refused separately while the account is read-only.

**A new table gets the guard from `require_two_factor_on`**, which now also
calls `read_only_guard_on` -- the line `check:rls-two-factor` already
insists on. A table a read-only clinic must still write (a log a READ leaves,
read-state, a person's own preferences, support chat) is exempted by name
inside `read_only_guard_on`; add it there, in a migration, rather than
dropping its trigger. Server routes get the same rule from
`requireActiveAccount`, which lets GET through and refuses other methods
except those in `readOnlyAllowsRequest`.

A card added during the grace week pays from the day the trial ended, not
from today: `subscribe.post.ts` anchors the billing cycle one period after
the trial's end and charges the days already used as a one-off line
(`graceBackdate`). Checkout cannot backdate a subscription itself.

## The bell: what is to do, and what is to know

The bell in the web's top bar (a side panel) and on the app's My Day (a
screen) replaced the "Tareas" list on Mi día (28 Dec 2026,
`20261228104500_bell_tasks_and_notices.sql`). Both draw
`components/bell/BellLists.vue` from `composables/useBell.ts`. It has two lists,
and something new goes in one of them, not in a counter of its own:

- **Por hacer** is `staff_tasks`, plus leave waiting for an owner, clocking
  corrections waiting for whoever did not start them (`time_corrections`: a
  person's request goes to an owner, an owner's proposal to the person) and
  patients assigned on Recalls. It is what the number counts (`my_bell()`), so a task
  must be something a person can finish. What a task is called and where it
  leads comes from `utils/bellTasks.ts`; a new sort of task that its columns
  do not already tell needs a value in `staff_tasks.kind`.
- **Avisos** is `staff_notices`, one row per person told, and only a dot. The
  row stores what the sentence needs, never the sentence or a patient's name:
  `noticeText` writes it in the reader's language. A trigger writes it when the
  database knows (leave decided, a mention, a task done);
  `noteForStaff` (`server/utils/staffNotices.ts`) when only the server does. A
  new push to staff that says something worth reading later writes one too.

Patients' messages and the team chat are in neither: they have their own
counters. Two things that are easy to get wrong:

- **Deleting a task sets `done_at` as well as `deleted_at`**, so whatever reads
  open tasks leaves it out by itself. Anything that reads FINISHED tasks has to
  add `.is('deleted_at', null)`, or a deleted one shows as done.
- **A task untouched for a month is not counted** (`isOldTask`, and the same rule
  in `my_bell()`): change both or the number and the list disagree.

## The audit trail covers a table only once it has a trigger

Settings → Activity log (owners only) reads three append-only tables from
`20261008070424_audit_trail.sql`: `audit_logs` (every change, with the values
before and after and a copy of deleted rows), `patient_access_log` (who opened
a patient's record or files, or exported patients) and `auth_events` (sign-ins,
two-factor and password changes, recorded from triggers on `auth.*`).

**A new table holding patient data, money or clinic settings is not audited
until its own migration adds the trigger** and its entity type to
`audit_logs_entity_type_check`:

```sql
create trigger trg_audit_my_table after insert or update or delete on my_table
  for each row execute function public.fn_audit_log('my_entity', 'columns,to,ignore');
```

The second argument lists bookkeeping columns something recomputes (a
counter, a `last_used_at`) so they do not write a row on every touch. Column
names that look like credentials are redacted automatically. A new staff
screen that SHOWS a patient's data, or exports it, should call
`useAccessLog()`; a trigger cannot see reads.

Server routes are attributed to the person calling them because the auth
guards in `server/utils/requirePermission.ts` swap the request's cached
service-role client for one carrying `x-audit-actor`
(`server/utils/auditActor.ts`). A route that builds its own service client
instead of calling `serverSupabaseServiceRole(event)` after the guard is
recorded as "QuiroFlow (automatic)".

## A new column on `accounts` needs a permission in its guard

Most of a clinic's settings are columns on `accounts`, and its update policy
lets any member update the row. What stops a receptionist changing the fees or
the WhatsApp templates through the REST API is the trigger
`accounts_guard_settings` (`20260930080701_accounts_settings_need_their_permission.sql`):
for every column an update CHANGES, it requires `settings_access` plus the
permission of the Settings page that owns it, via
`accounts_settings_permission(column)`.

A column that function does not list needs an **owner**. So a new settings
column works for owners and fails for everyone else -- "Only an owner can
change <column>" -- until it is added there, in the same migration that adds
the column, under the permission its page is gated on in
`components/settings/Nav.vue`. Owners and the service role pass untouched.

## VeriFactu: QuiroFlow can send for a clinic, and accepting that is manual

Settings → VeriFactu → **Who sends** lets a clinic use its own certificate or
have QuiroFlow send with the platform's, under one of the two authorisations
the AEAT accepts: an **apoderamiento IZ860** granted to Columnaquiro S.L.
(B16365504), or a **colaboración social** representation document the clinic
signs and uploads. The records still name the clinic as ObligadoEmision; only
the certificate on the connection changes.

The platform is an account, not configuration: `verifactu_platform` names
Columnaquiro's, and its uploaded certificate is the one that sends for every
delegated clinic. Its owners see "Clinics QuiroFlow sends for" on the same
page and **Confirm** each one. Nothing is sent for a clinic until then,
because the AEAT refuses every submission with **4112** until it has the
authorisation.

Confirming is a statement about the AEAT, so do the AEAT side first:

- **IZ860:** accept the apoderamiento in the AEAT's sede with Columnaquiro's
  certificate (Registro de Apoderamientos → apoderamientos recibidos). It has
  no effect until accepted. IZ862/IZ863 look the same and do not work.
- **Colaboración social:** needs the Tipo 017 agreement with the AEAT
  (comunicacion.sepri@correo.aeat.es), and a document that is really signed,
  by hand with ID or with a qualified e-signature. "I agree" in the app is
  not a signature.

A 4112 after confirming means one of those steps is missing or used the wrong
procedure code. It does not mean the certificate is broken.

## A factura says IVA or IGIC, and the database decides which

`facturas.tax_type` (`20261230190500_factura_igic.sql`) is set by a trigger on
insert and frozen: the clinic's choice in Settings → Invoicing
(`accounts.factura_tax_type`), or the postcode of its fiscal address (35/38 is
the Canaries) while it has not chosen. A rectificativa keeps the tax of the
factura it corrects.

So **nothing on a factura, a receipt or a report writes "IVA" by hand**. For an
issued factura use its own `tax_type` with `taxLabel()` and
`exemptionClause(code, type)` (`utils/facturaTax.ts`); for the clinic's current
tax use `useFacturaTaxType()`, or the RPC `factura_tax_type_of` on the server.
The exemption codes E1–E8 mean different laws under each tax. IPSI (Ceuta and
Melilla) is not built: those clinics are treated as IVA.

## Interface languages: English and Spanish inline, Portuguese and German from a catalog

Staff and patients can use the app in English, Spanish, Portuguese (Brazil)
or German (Settings › Account › Language, the sign-in toggle, the app's
Profile). Strings are still written as `t('English', 'Español')` at their call
site. Portuguese and German are looked up in `i18n/pt.json` and `i18n/de.json`,
**keyed by the English** (`utils/uiCatalog.ts`), and anything missing shows in
English.

So **a new or reworded English string needs a Portuguese and a German entry**,
or `npm run check:i18n` (part of `preflight`) fails and lists it.
`npm run i18n:todo` writes what is missing, with the Spanish and the file, to
`i18n-todo.json`. `npm run i18n:prune` drops entries nothing uses any more.
Rewording the English orphans the old key, so the pruned entry has to be
re-added under the new one.

**Each half of a catalog is kept in sorted key order**, and `check:i18n`
fails a file that is not. Add new entries anywhere, then run
`npm run i18n:sort`. Most UI PRs add strings, and appended at the end of a
section any two of them edit the same lines. The merge queue then drops the
second PR as `merge_conflict` without saying why: #1568 twice and #1574 once
on 10 Dec 2026. Sorted, a new key lands between its alphabetical neighbours,
and git merges two insertions cleanly once one unchanged line separates them.
Over the 60 most recent PRs that added keys, 3.8% of pairs would still share
an insertion point; appended, every pair adding to the same
section conflicts. A `.gitattributes` merge
driver cannot do this: GitHub merges PRs and queue entries on its own servers
and applies none, not even the built-in `union`. When a catalog does
conflict, in a local merge or rebase, `npm run i18n:sort` also resolves it.
It merges git's three versions key by key and lists any key both sides
changed differently.

Template literals are keyed with their `${…}` numbered: ``t(`Hello ${name}`, …)``
is `"Hello {0}"`. A value that is itself an English word
(`${n === 1 ? 'visit' : 'visits'}`) is translated with a word list,
`{1|visit=consulta|visits=consultas}`. `[en, es]` pairs and `{ en, es }`
objects are collected too, because they reach `t()` as `t(pair[0], pair[1])`.
Code that picks a language by hand (`lang === 'en' ? a : b`) shows Spanish to
Portuguese and German readers, so go through `t()`. Use `uiLocaleTag(lang)`, or
`t('en-GB', 'es-ES')`, for Intl.

Deliberately English/Spanish only: the legal pages (not machine-translated),
and everything a clinic **sends** — emails, WhatsApp and automation templates,
PDFs, the receptionist. Those follow `patients.preferred_language`, not the
interface. The public booking page has its own es/en/fr set
(`utils/bookingLanguage.ts`) for the same reason.

## Email has a daily budget, and campaigns wait for it

Resend's free plan sends 100 emails a day and Brevo's 300 (the fallback in
`server/utils/resend.ts`); past that each one refuses. Every send through
`deliverEmail` is counted per UTC day in `email_daily_usage`
(`20261113062158_email_send_budget.sql`), because Resend's quota resets at
00:00 UTC.

Two kinds of email share that budget. **Transactional** -- confirmations,
reminders, invoices, anything a person sends from the app -- goes out at
once, as it always did. **Campaign** email -- a step of a marketing
automation, or of one aimed at a segment or a list (`isBulkEmailRule`) --
first takes a slot via `claim_bulk_email`, which never hands out the reserve
kept for transactional email and splits the rest fairly between clinics that
are waiting. With no slot the run parks (`waiting_for = 'email_quota'`) at the
same step and resumes tomorrow, inside the rule's sending hours or 09:00-20:00
clinic time. So a 900-patient newsletter goes out over three days instead of
failing after 400 and taking the day's reminders down with it. The runs table
is the queue: consent and stop conditions are re-checked when it sends.

The kind is set by `withEmailScope` around the engine's send step and read
back in `deliverEmail`, so nothing in between takes a parameter for it. A send
outside any scope is transactional. Everything that touches the budget tables
fails open: a budget that cannot be read never stops an email.

**Moving to a paid plan is an environment change, not a code change:**
`NUXT_EMAIL_DAILY_LIMIT_RESEND` / `NUXT_EMAIL_DAILY_LIMIT_BREVO` (empty = the
free plan's 100 / 300, `0` = no daily limit, a number = that many a day; on a
monthly plan, the month / 30 spreads a big campaign instead of spending the
month in a day) and `NUXT_EMAIL_TRANSACTIONAL_RESERVE` (empty = a quarter of
the day). A provider that refuses on quota is marked exhausted for the day
whatever the config says, so a wrong limit costs a deferral, not lost email.

**Resend is not asked past its daily limit.** It does not refuse at 100: on
2 Jan 2027 it took about 200, and accepted the last few without ever sending
them. Past the limit `sendWithFallback` goes straight to Brevo.

**Brevo only accepts IP addresses authorised in its account** (Security >
Authorised IPs). A new server address refuses every email until it is added
there. That raises the `brevo-down` alert, which goes out through Amazon SES
when neither provider will take it, and campaigns wait meanwhile.

**Amazon SES sends for the clinics `NUXT_EMAIL_SES_REGIONS` lists**
(`server/utils/sesEmail.ts`), by `accounts.region`: empty is nobody, `us`
the US clinics, `us,eu` everyone. It exists for HIPAA: Resend and Brevo sign
no BAA, SES is under QuiroFlow's AWS one. A listed clinic's email never falls
back to Resend or Brevo, and takes no slot of the budget above. So a send to
a patient has to say which clinic it is for -- `accountId` on
`deliverEmail`/`sendResendEmail`, or the automation's email scope -- or it
goes the old way. The domain, DKIM, MAIL FROM `ses.quiroflow.com` and the
host role's `ses-send-quiroflow` policy were set up by hand, not in CDK.

**What SES did with an email comes back through SNS** to
`/api/webhooks/ses`, as Resend's and Brevo's events do to theirs. The
configuration set and the topic are the CDK stack `QuiroflowEmail`;
`NUXT_SES_CONFIGURATION_SET` and `NUXT_SES_EVENTS_TOPIC_ARN` turn them on. Set
the first only once the stack is deployed: SES refuses every email that names
a set it does not have.

**The app itself never stops mailing an address that bounced.** Nothing that
sends reads `email_messages.bounced_at`; each provider keeps a suppression
list of its own, and they do not share it. So a provider taken into use starts
by bouncing the addresses the last one had learned to skip, and SES puts an
account under review at 5% bounces and stops it at 10%. Load the known ones
into its list first (`infra/cdk/README.md`, "QuiroflowEmail").

SES also takes only 14 emails a second, so `sendViaSes` spaces them 100 ms
apart. That holds because the app is one process; a second one would need to
share it.

## Text messages (SMS) are for US clinics, from a number of their own

One Twilio account, QuiroFlow's, for every clinic
(`NUXT_TWILIO_ACCOUNT_SID`, `NUXT_TWILIO_AUTH_TOKEN`); each clinic has one
toll-free number in it, verified in the clinic's name. Which clinic has which
number is a row of `sms_connections`, written by hand with the service role:
`pending` keeps what arrives and sends nothing, `active` sends. The number's
incoming-message webhook in Twilio is
`https://app.quiroflow.com/api/sms/webhook` (POST); sends name their own status
callback. Both check Twilio's signature against that configured address, so a
wrong one there is a 403, not a lost setting.

A text is a row of `whatsapp_messages` with `channel = 'sms'`, in the same
conversation as the person's WhatsApps. So **anything that asks "did they write
in the last 24 hours" for WhatsApp has to filter the channel**: a text does not
open Meta's window.

**Every text goes through `sendSms`, after `automaticSmsPhone`** (automatic) or
the checks of `/api/sms/send` (a person at the desk). Automatic ones need
`patients.sms_consent_at`; nobody who answered STOP (`sms_opt_outs`, kept by
phone number) is texted at all, and only a START from that phone undoes it. A
text says the clinic, the day and the hour (`appointmentSms`): never the reason
for the visit, and always in English, which is the wording the number was
verified with. "CANCEL" is one of the words for STOP, so a text never cancels a
visit, and the AI receptionist does not answer texts.

`sms_monthly_usage(account, month)` counts what a clinic is charged for.

## Automation triggers are atoms; `trigger_event` is only kept for old code

What starts an automation is `automation_rules.trigger`
(`utils/automationTrigger.ts`): a subject (appointment, patient, bono…), a
moment of it (is booked, its start, their birthday…) and an optional timing
("24 h before", "2 days after"). Everything narrower is an "only if" filter.
The engine, the crons and the builder read `trigger` and nothing else.

`trigger_event` and the old settings inside `filters` (`hours_before`,
`days_after`, `trigger_tag`…) are still written beside it, by
`ruleColumnsForAtom`, so a rollback to a release from before the atoms keeps
working; an atom the old names cannot say is saved as `trigger_event = 'atom'`,
which old code never selects. A database trigger
(`automation_rules_derive_trigger`) derives `trigger` whenever code that only
knows the old columns saves a rule. **Drop both in a later PR**, once no
release from before `20261124120000_automation_trigger_atoms.sql` can come back.

So: **a new kind of trigger is a new moment in `TRIGGER_MOMENTS`**, raised
through `rulesForRaisedEvent` or found by a check in
`server/utils/automationAtomRules.ts` -- never a new `trigger_event` value.
A moment found by a check claims each row once in its own table (the old ones
keep theirs, so nothing they sent is sent again).

## The AI receptionist: a booking failure is fixed in code or in an eval, not in the prompt

Between 12 Oct and 23 Nov 2026 the receptionist took 140 commits, most of
them one more line in the prompt for the failure of the day before; 98 of
those lines carry the date of the patient they were written for. Each held
until it did not, and each new one could quietly undo an older one, because
nothing ran the model against the old cases.

What a reply DOES is now decided by code wherever it can be:

- **An offer is a row** (`receptionist_offers`). `offer_times` checks every
  time against the diary with the same reading `book_appointment` uses, and
  keeps what the times are for and who each is free with.
- **A time accepted from an offer is booked by code**
  (`acceptOfferedTime`, `server/utils/receptionistOffers.ts`), through
  `book_appointment`'s own handler, and confirmed in words written from the
  booking. No model is asked. Anything short of certain -- a question beside
  the time, a booking the handler refuses, someone new whose name is not on
  record -- falls through to the model exactly as before.
- **Words can always be written from data.** A reply that comes back empty
  after an offer or a booking, or names times other than the ones under it,
  goes out as `offerInWords` / `confirmationInWords` instead of being handed
  to a person.
- **A reply with nothing to send is tried once more on the same model** before
  anyone is handed over, unless the first try already changed the diary. Never
  on a dearer one: the prompt is cached per model, so one retry on Sonnet cost
  more than the day's replies on Haiku.
- **The 15-minute job looks for the result, not the cause**
  (`handOverAcceptedUnbooked`): a time somebody accepted, no visit at that
  time, nobody having answered -- a person is told which time.

So when it gets a booking wrong, look at `receptionist_reply_traces`
(`checks`, `tool_uses`, `model`; `model = 'code'` is a reply no model wrote)
and fix it where it broke: a handler that should refuse, a match that should
not have been made, a sentence that should be written from data. If it
really is the model's judgement, add the conversation to
`tests/evals/receptionist/receptionist.eval.ts` with invented people first,
watch it fail, and only then touch the wording.
`.github/workflows/receptionist-evals.yml` runs those cases against the real
model on every pull request that touches the receptionist; it needs the
repository secret `EVAL_ANTHROPIC_API_KEY` (a key kept for evals, not
production's) and skips with a warning without it.

## The AI receptionist is layered: know which layer a change belongs to

A reply goes through these in order, the same for a lead and a patient:

1. **Context** -- who is writing, what is booked, what is free
   (`receptionistDraft.ts` for leads, `patientReplyDraft.ts` for patients; these
   two differ because the data does).
2. **Policy** -- `utils/receptionistPolicy.ts`: what goes to a person whatever
   the model thinks (a warning sign, a complaint, a refund). Strictest first,
   and never looser than the prompt. Only a phrase nobody at a clinic would
   argue with belongs here; "sometimes a reason" is the prompt's. Every new
   pattern needs its list of sentences it must NOT match.
3. **Decision** -- code when it can be certain (`acceptOfferedTime`), otherwise
   the model (`receptionistModel.ts`).
4. **Review** -- `REPLY_CHECKS` in `server/utils/receptionistReview.ts`: one
   small check per thing a reply may get wrong, in a list whose order matters.
   A new one is an entry there with a test, never a branch in the loop.
5. **Delivery** -- `server/utils/receptionistDelivery.ts`: recorded, held back,
   sent, handed over. One copy for both sides; what differs is only where the
   conversation is kept (a `Desk`). A fix made here reaches leads and patients.

## A top-level import in `server/utils` loads for every route

Nitro bundles every module under `server/utils` into the one chunk the
server evaluates before answering anything (`chunks/nitro/nitro.mjs`),
whichever route is being served. On Netlify that chunk ran on every cold
start of the function. So a
`import sharp from 'sharp'` at the top of `compressPatientFile.ts` loaded
19 MB of native code -- ~800 ms on a fast machine, more on a Lambda -- for a
login page that would never touch a file. pdfkit, pdf-lib, qrcode, Stripe
and the Anthropic SDK rode in the same way, and a cold `/login` measured
1.9 s to first byte on 17 Oct 2026 (warm: 0.5-0.8 s).

On AWS the app is one long-lived Node process in a container on a 2 GB host,
so a heavy top-level import no longer slows every cold request. It still
costs startup time on every deploy and restart. It also costs memory inside
the app container's 640 MiB limit (`infra/docker/README.md`). The rule stays.

A library that only some requests need is loaded inside the function that
needs it:

```ts
const { default: PDFDocument } = await import('pdfkit')
```

with `import type` kept at the top for its types. The factories that hand
out a client (`stripeForPlatform()`, `createAnthropicClient()`) are async
for this reason. To check a change has not pulled something back in, build
what production runs and grep the startup chunk:

```bash
NITRO_PRESET=node-server npm run build
```

```bash
grep -o "from '\(sharp\|pdfkit\|pdf-lib\|stripe\|@anthropic-ai/sdk\|qrcode\)'" .output/server/chunks/nitro/nitro.mjs
```

It prints nothing when the chunk is clean.

## The AI receptionist: run the evals before changing what it is told

Every receptionist incident so far was fixed with one more line in its
prompt, and the unit tests only pin that the line is there. Whether the model
still does the right thing with a real conversation is checked by
`npm run eval:receptionist` (`tests/evals/receptionist`): conversations shaped
on real incidents, with invented people, through the real prompt builders and
model loop. Run it before changing the prompt, the base rules, the tools or the
model, and add a case for each new incident. It is not in CI -- it costs money
and the model is not deterministic -- and it needs a non-production key in
`~/.quiroflow-eval-anthropic-key` or `ANTHROPIC_API_KEY`.

What each reply in production did is in `receptionist_reply_traces`: its outcome
(sent, drafted, held and why, refused, failed), the tools it called with
their dates, times and types, which checks in code rewrote or withheld it,
and its tokens. Count from there, not from impressions, when asking whether
a change made it better.

## A job that calls its own site needs a cron behind it

On Netlify, a function's HTTP call to its own site was treated as a loop after
about nine hops, and the next call was dropped silently. It never reached the
function, and there was no log line and no status. A job that "calls the next
run itself" therefore stopped every ~45 seconds, however healthy it was. The
PracticeHub website jobs (signed forms, invoice originals) were built that way
and crawled for weeks before anyone noticed. The first invoice-originals run
stopped at exactly nine runs, twice. A call from the scheduler starts a fresh
count, so a self-chaining job has a cron that restarts it every minute
(`practicehub-web-cron`, `server/utils/practicehubWebChain.ts`), not a
fifteen-minute safety net.

That limit was Netlify's, and it was measured there. On AWS the every-minute
schedule still does the restarting. Keep that pattern rather than relying on
an unbroken chain.

## Production runs on AWS

Since the cutover on 19 Dec 2026, production is AWS in eu-west-1. It is no
longer Netlify and hosted Supabase:

- **RDS Postgres** for the database, and **S3** for patient files. The S3
  bucket is replicated to a separate backups account.
- **One EC2 host** (t4g.small, arm64) runs the Docker Compose stack in
  `infra/docker`:
  - the app (Nuxt built with the `node-server` preset)
  - a worker and a cron consumer
  - Caddy
  - Supabase's own open-source services, self-hosted: GoTrue (auth),
    PostgREST, Storage and Realtime.

  So supabase-js, RLS, `auth.uid()` and the migrations work as before.
- **CloudFront** in front of `app.quiroflow.com`, `api.quiroflow.com` (the
  mobile app's API URL) and the clinic subdomains. DNS is still Netlify DNS
  (zone quiroflow.com).
- **Crons** run as EventBridge Scheduler → SQS → the cron consumer (below).

The infrastructure is code in `infra/cdk`; start with its README.
`cdk deploy` is run by hand from local AWS profiles, and only with the
owner's go-ahead. The move itself, and the rollback, are in
`docs/aws/migration-runbook.md`.

The old Supabase project (`oyaprkfurtuujdfafptw`) is read-only and stale,
and will be deleted. Its MCP tools still answer, but they return old data,
and every write fails without saying why. Do not use them for anything about
production.

**Locally nothing changed.** `supabase start` still runs the database, auth
and API for development and for the specs. `npm run build` still defaults to
the `netlify` preset. What ships is the Docker image, which sets
`NITRO_PRESET=node-server` (`Dockerfile`).

## Deploying — a published release, via GitHub Actions

**Merging does not deploy.** `.github/workflows/deploy-aws.yml` runs when a
GitHub release is **published**:

1. **Checks.** Every migration in the release is applied on RDS, and every
   `*-cron` endpoint has an enabled EventBridge schedule.
2. **Image.** It builds the app image natively on an arm64 runner and pushes
   it to ECR, tagged with the commit. A tag already in ECR is reused rather
   than rebuilt.
3. **Ship.** It uploads the compose bundle and runs the host's `deploy.sh`
   through SSM. That fails the release if the app container is not healthy
   within three minutes.

What makes this the production path is the repository variable
`AWS_DEPLOY_ENABLED`, `true` since the cutover. While it is set,
`deploy.yml` (Netlify) ignores releases. Started by hand, `deploy.yml` still
deploys to Netlify, and that is the rollback path in the runbook.

Releases, rather than a deploy on every merge, date from Netlify: each
production deploy there cost 15 credits, and three merges on 13 Sep 2026
exhausted the allowance. That cost no longer applies. Batching merges into
deliberate releases stays.

**So `main` and production are different things.** Whatever is merged is
not live until someone publishes a release, and that applies to a security
fix exactly as much as to a feature. Before concluding that a merged fix is in
effect, check what production is actually running. The last successful
"Deploy to AWS" run names the tag it shipped:

```bash
gh run list --workflow deploy-aws.yml --status success --limit 1
```

The workflow checks out **the release's tag**, not `main`, so a release ships
the commit it names rather than anything merged since. A manual
`workflow_dispatch` run takes an optional `ref`. Pass an older tag to roll
back. Start it from `main`: the deploy role it assumes through GitHub's OIDC
token trusts only this repository's tags and `main`.

**Secrets are repository secrets, not organization ones**, for example
`AWS_DB_URL`. A Free-plan organization does not expose org secrets to a
private repository. The secret then silently resolves to an empty string, and
the step fails with an error that names something else. That cost hours with
`NETLIFY_AUTH_TOKEN` (`Unauthorized: could not retrieve project`).

**A release does not apply migrations, and never has.** The workflow builds
and uploads; nothing runs `supabase db push`. So a migration can merge, pass
CI, ride a release into production and leave its columns missing while the
deploy still reports success. That shipped twice on 15 Sep — the second time
v1.9.0 went live with a Billing tab reading `payments.created_by` against a
table that had no such column, and every patient's ledger failed with
`42703: column "created_by" does not exist` until someone noticed.

`npm run check:migrations-applied` runs as the first check of the deploy and
fails it when the database is behind the code. It is a check, not a push: a
failed deploy leaves production as it was, an applied migration does not.

**Applying is no longer a human step.** `.github/workflows/migrate.yml` runs
`npm run apply:migrations` on every push to `main` that touches
`supabase/migrations/`. So the schema goes live when a PR merges, and a
release later ships code onto a schema that is already there. The deploy
check above stays exactly where it is and should never fire.

**It does not use `supabase db push`, and must not.** That was the first
attempt and it cannot work on this database. `db push` refuses unless the
local migrations directory is a superset of the remote history, and this repo
can never satisfy that: the hand-numbered migrations are files named
`0001_*.sql` but are recorded remotely under generated timestamps, so push
sees ~170 remote versions with no local file and stops with *"Remote migration
versions not found in local migrations directory"*. It failed on the first
migration to merge after the workflow was added -- the workflow went red and
the migration silently did not apply -- and it would have failed on every
merge after that. Do not "fix" it with the repair the CLI suggests:
`migration repair --status reverted` deletes those history rows, after which
push would see `0001..0174` as unapplied and try to RUN them against populated
production.

`scripts/apply-migrations.mjs` applies only the **timestamped** migrations the
database is missing, in version order, each one in a single transaction
together with its `schema_migrations` row -- so a failure rolls that migration
back, records nothing, and stops without attempting the ones after it. That is
exactly the set `check-migrations-applied.mjs` compares, which is what keeps
the apply and the deploy's check from disagreeing about what counts as a
migration.

That is deliberately a separate workflow rather than a step inside the deploy.
Applying DDL as a side effect of shipping code would fail a deploy halfway
through; here a refused push touches nothing else, and production keeps
running the old code against the old schema. It also fixes a problem the
manual route had: applying through an MCP tool stamps that tool's OWN
timestamp into `schema_migrations`, which is the drift described below and had
to be hand-corrected every time. The script records the repo's version.

It reaches RDS through an SSM tunnel (`.github/actions/rds-tunnel`) with the
repository secret `AWS_DB_URL`. That is the same tunnel and the same secret
`deploy-aws.yml`'s checks use, so the apply and the check that guards the
deploy cannot end up pointed at different databases. `AWS_DEPLOY_ENABLED`
switches this too. Unset, `migrate.yml` would apply to Supabase through
`SUPABASE_DB_URL`. That is only right if production ever moves back, and
today it would fail, because Supabase is read-only.

**The cost: between a merge and the next release, production runs the code
that is ALREADY LIVE against the new schema.** A migration that drops a
column, table or function the live code still calls breaks it in that window,
and `check:migrations-applied` cannot see it — the database is ahead, not
behind, which is the opposite of what it tests. So migrations must be
backwards-compatible with what is deployed, and
`npm run check:migration-compatibility` (part of `preflight`) fails a PR whose
new migration removes something still referenced under `components/`,
`pages/`, `server/`, `composables/`, `utils/`, `middleware/`, `plugins/` or
`mobile/`. Re-creating the name in the same migration is not a removal —
dropping `next_factura_number(uuid)` to replace it with a two-argument version
left every caller working. To proceed anyway, say why in the migration itself:

```sql
-- compat-ok: nothing has read this column since the importer was retired
```

That window is not new. It was previously as long as it took someone to
notice a failing deploy; automating the apply makes it short and predictable
rather than open-ended.

The check covers **timestamped migrations only**. The hand-numbered ones
(0001-0174) are recorded under generated versions with the number folded into
the name -- `0165_clinic_code_lookup` is version `20260911135143` -- and 29 are
not recorded at all, so comparing versions calls every one of them missing.
That is not a hole, because `npm run check:migrations` now **rejects any new
hand-numbered file**: everything added from here on is timestamped and
therefore checked. The two scripts hold each other up; weaken that rule and
migrations start escaping the applied-check silently.

Do not try to answer "is this migration applied?" by comparing the newest
version in `schema_migrations` against the repo. A migration applied out of
order sits BELOW that high-water mark and is invisible to the comparison —
which is exactly how `20260915100557` was missed after being looked for. The
version table had also drifted: nineteen migrations had been applied by a
tool that stamps its own timestamp, so the same migration sat in the repo as
`20260914171332_lead_marketing_consent` and in the database as
`20260915035219`. Each was verified present by its actual objects and
recorded at its repo version, so the two now line up. If the check reports
something you are sure is applied, suspect that drift has restarted, and
confirm against the objects before recording anything by hand.

**Scheduling a cron is a manual step too, and it is easy to forget.** On
Supabase, each `*-cron.post.ts` endpoint was called by a pg_cron job created
by hand against the production database -- `cron.schedule` needed the real
URL and `NUXT_CRON_SECRET`, which is why `0081_enable_pg_cron.sql` says the
schedule "is applied separately there". So an endpoint could be written,
reviewed, tested, merged and deployed while nothing ever called it, and
nothing looked wrong: an endpoint nobody calls is indistinguishable from one
with nothing to do. `lead-sequence-cron` shipped on 14 Sep and had still
never run on the 16th -- every lead drip would have started, sent its first
message, parked at the first delay and stayed there. It went unnoticed for
two days only because a separate bug cancelled every run before it reached a
delay; one failure hid another.

**On AWS a cron is a line in `infra/cdk/lib/crons.ts`, plus a `cdk deploy`.**
pg_net does not exist on RDS. Each HTTP cron is an EventBridge Scheduler
schedule that puts a message on the `quiroflow-prod-cron` SQS queue. The cron
consumer on the host takes it and POSTs the endpoint on the app container,
with the `NUXT_CRON_SECRET` header the endpoints already check. The four
SQL-only jobs (`close-expired-bonos`, `prune-api-request-logs`,
`prune-cron-run-details`, `refresh-segment-members`) stay in pg_cron on RDS.

To add a cron:

1. Add an entry to `crons.ts`. `cd infra/cdk && npm test` fails on a
   `*-cron.post.ts` with no entry, but CI does not run that test.
2. Merge it.
3. Have the owner run `npx cdk deploy QuiroflowProd --profile quiroflow-prod`.

Until that deploy, the schedule does not exist. `deploy-aws.yml` runs
`check:crons-scheduled` with `CRON_SCHEDULER=eventbridge`, so any release
that ships the endpoint is refused until then. Keep `"cronsEnabled": true` in
`infra/cdk/cdk.json`. Without it, the next `cdk deploy` would quietly
disable every schedule.

## Releasing the mobile app to the stores

The two store accounts are not where you would guess, and two of the build
steps fail on this machine without an environment override. Both cost a
round trip to work out, neither is discoverable from the code.

- **Google Play lives under `hola@columnaquiro.com`**, not the personal
  Google account. `raulcatalanluis@gmail.com` is signed in to Play Console
  too, but it only has the unrelated *Fidmi* developer account, so the
  console shows "choose a developer account" with no QuiroFlow in it and
  looks like a permissions problem. Switch accounts.
- **App Store Connect: Xcode Cloud owns the build number.**
  `CURRENT_PROJECT_VERSION` in project.pbxproj is not what reaches Apple --
  `ci_scripts/ci_post_clone.sh` overwrites it on every cloud build, and
  those builds have run on every push to `main` for a while (they were in
  the 60s while git still said 15). `MARKETING_VERSION` moves only after
  a version is approved: see that script's comment for why a closed train
  rejects uploads rather than failing the build.
  **`.github/workflows/app-version-bump.yml` opens that bump PR itself**,
  hourly, once Apple's public lookup shows the version the repo still
  builds (`scripts/app-version-bump.mjs`; it also sets Android's
  hand-build defaults). Merging it stays manual. The lookup only sees
  versions ON SALE, so after approving a MANUAL release run the workflow
  by hand with `force`. Without the `APP_VERSION_BUMP_TOKEN` secret, the
  PR is opened with the workflow's own token and starts no CI: close
  and reopen it.
- **Both stores sell in Spain, France and Italy** -- Spain-only from
  2026-09-13, France and Italy added on 2026-11-23 because patients living
  in Spain keep an Italian or French store account and could not find the
  app. Add a country by hand: App Store Connect (Apple ID
  **hola@quiroflow.com**, not hola@columnaquiro.com, which is "not enabled
  for App Store Connect") → Pricing and Availability → Manage Availability,
  live within 24 h with no review; Play Console → Production →
  Países/Territorios → Editar, then send the change from Resumen de
  publicación, which Google reviews. On Apple, "Make this app available in
  new territories" may still be ticked and the API refuses to change it
  (`appAvailabilities` allows CREATE and GET only); the checkbox is
  supposed to appear inside the Manage Availability wizard's second step,
  but adding France and Italy showed only a confirm screen without it.
  Spain stays the storefront the code looks up and links to
  (`scripts/app-version-bump.mjs`, `utils/appLinks.ts`).
- **Android builds in GitHub Actions and lands on Play's internal testing
  track, never production.** `.github/workflows/android.yml` runs on every
  push to `main` that touches `mobile/` (the same pushes Xcode Cloud builds
  iOS on), and by hand from the Actions tab for a shared-code fix outside
  `mobile/`. It builds the signed AAB, uploads Sentry's source maps and R8
  mapping, and makes it the internal testing release; the bundle is also
  kept as a run artifact for a week. Going to production stays a click in
  Play Console (Testing → Internal testing → Promote release → Production),
  because Play publishes a production release the moment it is approved --
  sending it to review *is* the release. The service account only holds
  "release to testing tracks", so the workflow could not reach production
  if it tried.
  **versionCode is no longer edited by hand**: `scripts/google-play.mjs`
  asks Play for the highest code it has ever had, on any track, and builds
  with one more (`-PquiroflowVersionCode`). versionName is the iOS
  `MARKETING_VERSION` (`-PquiroflowVersionName`), so bumping that one value
  moves both stores. The literals in `build.gradle` are only what a hand
  build gets without those properties -- a hand build must pass the next
  code itself, or Play refuses it as already used. Prefer running the
  workflow.
  Repository secrets it needs (an unset or misspelt secret is an empty
  string, not an error, so the first step checks each one and names
  whichever is empty):
  - `PLAY_SERVICE_ACCOUNT_JSON` -- the JSON key of a Google Cloud service
    account invited in Play Console (under `hola@`) with "View app
    information" and "Release apps to testing tracks" on QuiroFlow only.
  - `ANDROID_UPLOAD_KEYSTORE_BASE64` -- `quiroflow-upload.keystore`, base64.
  - `ANDROID_KEYSTORE_PROPERTIES` -- the whole `keystore.properties` file;
    its `storeFile` must stay a bare file name, which is where the
    workflow writes the keystore.
  - `SENTRY_APP_AUTH_TOKEN` -- the `org:ci` token in
    `~/.quiroflow/sentry_auth_token`. Not the web's `SENTRY_AUTH_TOKEN`
    secret, whose scope nobody can read back.
  The repo is public, so the run logs are too: never `echo` or `cat`
  anything built from those secrets in a step.
- **The Android release build needs JDK 21.** The default JDK here is 17
  and `capacitor-android` compiles at source level 21, so `./gradlew
  bundleRelease` dies with "invalid source release: 21". Run it as
  `JAVA_HOME=/usr/local/opt/openjdk@21 ./gradlew bundleRelease`. Signing
  picks itself up from `android/keystore.properties` (gitignored, with
  `quiroflow-upload.keystore` beside it).
- **`npx cap sync` fails at `pod install` without a UTF-8 locale.** It
  copies the web assets to both platforms first, so the failure looks
  worse than it is -- rerun just the pods with
  `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install` in `mobile/ios/App`.
- **Uploading to App Store Connect from the CLI** works with
  `xcrun altool --upload-app -f App.ipa -t ios --apiKey J2TYK23YXQ
  --apiIssuer ac176fde-0772-4646-9e45-a7a2e4f65569`. The issuer is an
  account identifier, not a credential -- it is useless without the
  private key, which stays at
  `~/.appstoreconnect/private_keys/AuthKey_J2TYK23YXQ.p8` and must never
  be committed. Validate first with `--validate-app`; it catches the same
  problems minutes earlier than the upload does.
