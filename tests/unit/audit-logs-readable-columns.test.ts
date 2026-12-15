import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

// authenticated may read only the audit_logs columns granted to it, and
// PostgREST refuses the WHOLE select with 42501 if one column in it is not
// granted. The calendar panel's history is read as the signed-in person --
// through appointment_open, a security invoker function, which a missing
// grant fails just as whole (and with it everything else the visit's window
// reads) -- so every column it names has to be granted by some migration.

const files = readdirSync('supabase/migrations')
  .filter((f) => f.endsWith('.sql'))
  .sort()
const migrations = files.map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n')

/** The audit_logs columns the latest appointment_open reads, as `l.<column>` in its 'activity' part. */
function appointmentOpenColumns(): string[] {
  const latest = files
    .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8'))
    .filter((sql) => /create or replace function public\.appointment_open\(/i.test(sql))
    .at(-1)
  expect(latest, 'a migration defines appointment_open').to.not.equal(undefined)
  const activity = latest!.match(/'activity', case when([\s\S]*?)from audit_logs l([\s\S]*?)\), '\[\]'::jsonb\) end/)
  expect(activity, "appointment_open reads audit_logs in its 'activity' part").to.not.equal(null)
  return [...new Set([...`${activity![1]}${activity![2]}`.matchAll(/\bl\.(\w+)/g)].map((m) => m[1]!))]
}

function grantedColumns(): Set<string> {
  const granted = new Set<string>()
  for (const m of migrations.matchAll(/grant\s+select\s*\(([^)]*)\)\s*on\s+(?:public\.)?audit_logs\s+to\s+authenticated/gi)) {
    for (const c of m[1].split(',')) granted.add(c.trim())
  }
  return granted
}

describe('audit_logs columns the browser reads', () => {
  it('are all granted to authenticated', () => {
    const columns = appointmentOpenColumns()
    expect(columns).to.include.members(['summary', 'created_at', 'actor', 'team_member_id', 'entity_type', 'entity_id'])
    // The panel's own select, should it ever read the trail directly again.
    const panel = readFileSync('components/calendar/AppointmentPanel.vue', 'utf8')
    const select = panel.match(/\.from\('audit_logs'\)\s*\.select\('([^']*)'\)/)
    // Embedded resources (team_members(...)) are not audit_logs columns.
    if (select) columns.push(...select[1]!.replace(/\w+\([^)]*\)/g, '').split(',').map((c) => c.trim()).filter(Boolean))
    const granted = grantedColumns()
    expect(columns.filter((c) => !granted.has(c))).to.deep.equal([])
  })
})
