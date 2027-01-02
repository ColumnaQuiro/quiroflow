import { describe, expect, it, vi } from 'vitest'
import { emptyLookup, stepDetail, stepHeadline, stepTitle } from '../../utils/automationDescribe'
import { runDetailText } from '../../utils/automationRunDetail'
import { atomSentence } from '../../utils/automationTriggerText'
import { triggerLeadSourceMatches } from '../../utils/automationTriggerMatch'
import { historyByDay, mergeHistory, type HistoryItem } from '../../utils/automationHistory'
import { cleanTestValues, exampleTestValues, nextMonday, testFieldsUsed } from '../../utils/testSendValues'
import { DEFAULT_FOOTER_HTML, emailDesignHtml, type EmailDesign } from '../../utils/emailDesign'
import { birthdayHourIsDue } from '../../server/utils/birthdayAutomations'

// The server helpers this one sits beside reach for Nuxt's Supabase module.
vi.mock('#supabase/server', () => ({ serverSupabaseClient: vi.fn(), serverSupabaseServiceRole: vi.fn(), serverSupabaseUser: vi.fn() }))

const es = (_en: string, s: string) => s
const en = (e: string) => e
const lookup = emptyLookup()
const step = (action_type: string, config: Record<string, any>) => ({ id: 's', action_type, config, parent_id: null, branch: null, position: 0 }) as any

describe('a step under its kind', () => {
  it('is named without repeating the kind', () => {
    expect(stepHeadline(es, step('whatsapp_template', { template_name: 'recuperar_revision' }), lookup)).toBe('recuperar_revision')
    expect(stepHeadline(es, step('wait_until', { event: 'appointment.booked' }), lookup)).toBe('Hasta que reserve')
    expect(stepHeadline(es, step('tag', { mode: 'remove', tag: 'VIP' }), lookup)).toBe('Quitar «VIP»')
    expect(stepHeadline(es, step('lead_stage', { stage: 'contacted' }), lookup)).toBe('Pasar a «Contactado»')
  })
  it('keeps the kind where nothing else says it', () => {
    expect(stepTitle(es, step('whatsapp_template', { template_name: 'recuperar_revision' }), lookup)).toBe('WhatsApp «recuperar_revision»')
  })
  it('says what is missing', () => {
    expect(stepHeadline(es, step('tag', {}), lookup)).toBe('Elige una etiqueta')
    expect(stepHeadline(es, step('patient_type', {}), lookup)).toBe('Elige un tipo')
    expect(stepHeadline(es, step('email', {}), lookup)).toBe('Sin asunto')
  })
  it('names the fields of an email instead of showing their keys', () => {
    expect(stepHeadline(es, step('email', { subject: 'Hola, {{first_name}}' }), lookup)).not.toContain('{{')
    expect(stepDetail(es, step('email', { body: '<p>Hola {{first_name}}</p>' }), lookup, {} as any)).not.toContain('{{')
  })
  it('reads «al profesional», not «a el profesional»', () => {
    expect(stepTitle(es, step('notify', { to: { practitioner_of_appointment: true } }), lookup)).toBe('Avisar al profesional')
  })
})

describe('the trigger as a sentence', () => {
  it('reads like one', () => {
    expect(atomSentence(es, { subject: 'appointment', moment: 'completed' } as any)).toBe('Cuando una cita se completa')
    expect(atomSentence(es, { subject: 'lead', moment: 'created' } as any)).toBe('Cuando llega un lead')
    expect(atomSentence(en, { subject: 'lead', moment: 'created' } as any)).toBe('When a lead arrives')
  })
})

describe('where a lead comes from', () => {
  it('lets every source in when none is chosen', () => {
    expect(triggerLeadSourceMatches({}, 'web')).toBe(true)
    expect(triggerLeadSourceMatches({}, null)).toBe(true)
  })
  it('lets in only the chosen ones, whatever their case', () => {
    const only = { trigger_lead_sources: ['Formulario web'] }
    expect(triggerLeadSourceMatches(only, 'formulario web')).toBe(true)
    expect(triggerLeadSourceMatches(only, 'Instagram')).toBe(false)
    expect(triggerLeadSourceMatches(only, null)).toBe(false)
  })
  it('never lets in an excluded one, even when it is also chosen', () => {
    expect(triggerLeadSourceMatches({ trigger_lead_not_sources: ['Instagram'] }, 'instagram')).toBe(false)
    expect(triggerLeadSourceMatches({ trigger_lead_sources: ['Instagram'], trigger_lead_not_sources: ['Instagram'] }, 'Instagram')).toBe(false)
    expect(triggerLeadSourceMatches({ trigger_lead_not_sources: ['Instagram'] }, null)).toBe(true)
  })
})

describe('the hour a birthday goes out', () => {
  const at = (iso: string) => birthdayHourIsDue('09:00', new Date(iso), 'Europe/Madrid')
  it('is the clinic’s own, in winter and in summer', () => {
    expect(at('2027-01-15T07:59:00Z')).toBe(false)
    expect(at('2027-01-15T08:00:00Z')).toBe(true)
    expect(at('2027-07-15T07:00:00Z')).toBe(true)
    expect(at('2027-07-15T06:59:00Z')).toBe(false)
  })
  it('is not made up for at night', () => {
    expect(at('2027-01-15T22:30:00Z')).toBe(false)
  })
})

describe('the history', () => {
  const item = (o: Partial<HistoryItem>): HistoryItem => ({ kind: 'event', id: 'e', runId: 'r', stepId: 's', at: '2027-01-02T10:00:00Z', outcome: 'sent', label: null, detail: null, person: null, patientId: 'p', leadId: null, canRetry: false, ...o })
  const message = (o: Partial<HistoryItem> = {}) => item({ kind: 'whatsapp', id: 'm', runId: null, outcome: 'read', at: '2027-01-02T10:00:30Z', ...o })

  it('has one line per message, which can be retried', () => {
    const merged = mergeHistory([item({ outcome: 'failed', detail: 'Bad number', canRetry: true })], [message({ outcome: 'failed' })])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ id: 'm', runId: 'r', canRetry: true, detail: 'Bad number' })
  })
  it('does not join another person’s message, nor one sent at another time', () => {
    expect(mergeHistory([item({})], [message({ patientId: 'other' })])).toHaveLength(2)
    expect(mergeHistory([item({})], [message({ at: '2027-01-02T11:00:00Z' })])).toHaveLength(2)
  })
  it('joins each step’s row to one message only', () => {
    expect(mergeHistory([item({ id: 'a' }), item({ id: 'b' })], [message()])).toHaveLength(2)
  })
  it('keeps what is not a send, newest first', () => {
    const merged = mergeHistory([item({ id: 'w', outcome: 'waiting', at: '2027-01-02T09:00:00Z' })], [message()])
    expect(merged.map((i) => i.id)).toEqual(['m', 'w'])
  })
  it('groups by the day the reader sees', () => {
    const days = historyByDay([{ at: '2027-01-02T10:00Z' }, { at: '2027-01-02T08:00Z' }, { at: '2027-01-01T08:00Z' }], (iso) => iso.slice(0, 10))
    expect(days.map((d) => [d.day, d.items.length])).toEqual([['2027-01-02', 2], ['2027-01-01', 1]])
  })

  const read = (detail: string) => runDetailText(es, detail, 'es-ES', 'Europe/Madrid')
  it('says what the engine wrote in the reader’s words', () => {
    expect(read('Nobody to notify: no team member matches this step.')).toBe('Nadie a quien avisar: nadie del equipo coincide con este paso.')
    expect(read('Quiet hours: sending at 2027-01-04T09:00:00.000Z.')).toMatch(/^Fuera del horario de envío: sale el 4 ene, 10:00$/)
    expect(read('Until appointment.booked, or 2027-01-09T09:00:00.000Z')).toMatch(/^Como mucho, hasta el 9 ene, 10:00$/)
    expect(read('appointment.booked happened')).toBe('Reservó')
    expect(read('No appointment.booked before the deadline')).toBe('No ocurrió a tiempo')
    expect(read('Added the tag "VIP".')).toBe('Etiqueta «VIP» añadida')
    expect(read('Yes')).toBe('Sí')
  })
  it('reads a failed try, reason and all', () => {
    expect(read('Invalid number -- attempt 3 of 3; stopped until someone retries it.')).toBe('Invalid number · parado tras 3 intentos')
    expect(read('Invalid number -- attempt 1 of 3; trying again in 15 minutes.')).toBe('Invalid number · intento 1 de 3')
  })
  it('leaves what it does not know as it was', () => {
    expect(read('Something else entirely')).toBe('Something else entirely')
  })
})

describe('a test send', () => {
  it('is for a visit next Monday, never today', () => {
    expect(nextMonday(new Date(2027, 0, 2)).getDate()).toBe(4)
    expect(nextMonday(new Date(2027, 0, 4)).getDate()).toBe(11)
    expect(exampleTestValues(new Date(2027, 0, 2)).appointment_date).toBe('lunes, 4 de enero')
  })
  it('asks only for the fields the messages use', () => {
    const steps = [
      { action_type: 'whatsapp_template', config: { variables: [{ source: 'first_name' }, { source: 'clinic_name' }, { source: 'text', text: 'x' }], fallback_email: { body: '{{last_name}}' } } },
      { action_type: 'email', config: { body: 'Hola {{first_name}} {{appointment_time}} {{booking_link}}' } },
    ]
    expect(testFieldsUsed(steps)).toEqual(['first_name', 'appointment_time'])
  })
  it('takes known fields only', () => {
    expect(cleanTestValues({ first_name: 'Lucía', is_admin: 'yes' }, ['first_name'])).toEqual({ first_name: 'Lucía' })
    expect(cleanTestValues(null, ['first_name'])).toEqual({})
  })
})

describe('the clinic’s footer in its emails', () => {
  const design = (html: string): EmailDesign => ({ version: 1, blocks: [{ id: 'f', type: 'footer', html }] }) as EmailDesign
  const render = (html: string, footer?: string) => emailDesignHtml(design(html), { branding: footer ? { footer } : null } as any)
  it('stands in for the standard one, as plain text', () => {
    const out = render(DEFAULT_FOOTER_HTML, 'Clínica Demo\n<b>Calle</b> 1')
    expect(out).toContain('Clínica Demo<br>')
    expect(out).toContain('&lt;b&gt;Calle')
  })
  it('leaves one written for that email alone', () => {
    const out = render('<p>Solo este email</p>', 'Pie de la clínica')
    expect(out).toContain('Solo este email')
    expect(out).not.toContain('Pie de la clínica')
  })
})
