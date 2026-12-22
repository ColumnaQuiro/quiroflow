#!/usr/bin/env node
// Fails when a screen reads or writes a table that already has its own home.
//
// The structure audit (Dec 2026) found the same table queried from a dozen
// screens, each with its own select, its own filters and its own idea of
// what a failure means: the web and the app reading the same rows two
// different ways, and a fix in one never reaching the other. Phases 1-5
// moved those reads into composables/ and utils/, one domain at a time.
//
// The tables below are the ones that are now touched only from there (or
// from server/), and never from a component, page or layout, on the web or
// in the app. A screen that needs one goes through the file named beside
// it; `supabase.from('<table>')` in components/, pages/ or layouts/ fails
// here. The list grows with each PR that moves a domain out of its screens.
// (check-team-directory and check-appointment-type-directory are narrower:
// one table each, and only the reads their shared directory already holds.)
//
// A query that has a reason to sit in a screen says so on its line, or the
// line above: `// screen-query-ok: <why>`.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOTS = ['components', 'pages', 'layouts', 'mobile/components', 'mobile/pages', 'mobile/layouts']

// table -> where its reads and writes live now.
const OWNED = {
  automation_actions: 'composables/useAutomationBuilder.ts (the builder) or utils/automationUses.ts (what rules send)',
  calendar_bands: 'composables/useCalendarRange.ts',
  channel_spend: 'composables/useReportData.ts (readChannelSpend)',
  email_templates: 'composables/useEmailTemplates.ts',
  exercise_programs: 'composables/useExercisePrograms.ts (readExerciseProgramNames for names only)',
  exercise_schedules: 'composables/useExerciseSchedules.ts (readScheduledExerciseIds for the exercises they name)',
  habit_checkins: 'utils/careActivity.ts (readCareActivity) or mobile/composables/useHabits.ts (the app\'s habits)',
  import_jobs: 'composables/useImportJob.ts (readPracticeHubLocations for the locations found)',
  inbox_ai_pauses: 'utils/inboxAiState.ts',
  inbox_notes: 'composables/useInboxNotes.ts',
  inbox_reads: 'utils/inboxReads.ts (readInboxReads, writeInboxReads)',
  inbox_reply_drafts: 'utils/inboxAiState.ts',
  inbox_snoozes: 'utils/inboxSnooze.ts (readInboxSnoozes, setInboxSnooze)',
  lead_events: 'the /api/growth/leads routes',
  patient_exercise_logs: 'utils/careActivity.ts (readCareActivity)',
  patient_exercise_schedules: 'composables/useExerciseSchedules.ts (usePatientExerciseSchedule)',
  patient_exercises: 'composables/usePatientExercises.ts (patient) or useStaffExercises.ts (staff)',
  patient_list_members: 'composables/usePatientLists.ts',
  patient_lists: 'composables/usePatientLists.ts',
  patient_segments: 'composables/usePatientSegments.ts',
  patient_types: 'composables/usePatientTypes.ts',
  pay_plans: 'composables/usePayMonth.ts (loadPayMonth to read, savePayPlan to save)',
  receptionist_replies: 'composables/useReceptionistQuiet.ts (countReceptionistTrialReplies)',
  team_message_reads: 'composables/useTeamChat.ts (web) or mobile/composables/useStaffTeamChat.ts (app)',
  team_messages: 'composables/useTeamChat.ts (web) or mobile/composables/useStaffTeamChat.ts (app)',
  visit_pain_scores: 'utils/visitPain.ts (readVisitPain)',
}

const QUERY = new RegExp(String.raw`\.from\(\s*['"\x60](${Object.keys(OWNED).join('|')})['"\x60]`, 'g')

function* files(dir) {
  let entries
  try { entries = readdirSync(dir) } catch { return }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (name.endsWith('.vue') || name.endsWith('.ts')) yield path
  }
}

const found = []
for (const r of ROOTS) {
  for (const path of files(join(root, r))) {
    const lines = readFileSync(path, 'utf8').split('\n')
    lines.forEach((line, i) => {
      for (const m of line.matchAll(QUERY)) {
        if (line.includes('screen-query-ok') || (lines[i - 1] ?? '').includes('screen-query-ok')) continue
        found.push({ file: relative(root, path), line: i + 1, table: m[1] })
      }
    })
  }
}

if (found.length) {
  console.error('A screen queries a table that has its own home; go through it instead:\n')
  for (const f of found) console.error(`  ${f.file}:${f.line}  ${f.table} -> ${OWNED[f.table]}`)
  console.error('\nIf this query has a reason to sit in the screen, say why on its line: `// screen-query-ok: <why>`.')
  process.exit(1)
}
console.log(`screen-queries: ${Object.keys(OWNED).length} tables are only queried from their composable or util`)
