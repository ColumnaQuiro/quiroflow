import { describe, expect, it } from 'vitest'
import { evaluateBranch, whatsappUndeliverable } from '../../utils/automationConditions'
import { conditionText, emptyLookup } from '../../utils/automationDescribe'
import { conditionFieldDef } from '../../utils/automationCatalog'

// The two questions a lead welcome needs to follow an agency's flow: which
// quick-reply button they tapped, and whether it is morning at the clinic.

describe('reply_text: what they wrote back on WhatsApp', () => {
  const branch = (op: string, value: string) => ({ match: 'all' as const, conditions: [{ field: 'reply_text', op: op as 'contains', value }] })

  it('follows a quick-reply button, which arrives as its own title', () => {
    expect(evaluateBranch(branch('contains', 'llaméis'), { reply_text: ['Prefiero que me llaméis'] })).toBe(true)
  })

  it('holds when any one message matches, whatever came before it', () => {
    expect(evaluateBranch(branch('contains', 'llaméis'), { reply_text: ['hola', 'Prefiero que me llaméis'] })).toBe(true)
  })

  it('is case-insensitive, and "is exactly" wants the whole message', () => {
    expect(evaluateBranch(branch('is', 'prefiero que me llaméis'), { reply_text: ['Prefiero que me llaméis'] })).toBe(true)
    expect(evaluateBranch(branch('is', 'llaméis'), { reply_text: ['Prefiero que me llaméis'] })).toBe(false)
  })

  it('no reply at all: "contains" is no, "does not contain" is yes', () => {
    expect(evaluateBranch(branch('contains', 'llaméis'), { reply_text: [] })).toBe(false)
    expect(evaluateBranch(branch('not_contains', 'llaméis'), { reply_text: [] })).toBe(true)
  })
})

describe('clinic_hour: the hour on the clinic clock', () => {
  const morning = {
    match: 'all' as const,
    conditions: [
      { field: 'clinic_hour', op: 'gte' as const, value: 8 },
      { field: 'clinic_hour', op: 'lt' as const, value: 12 },
    ],
  }

  it('8 to 11 is morning; 12 is not, and neither is 7', () => {
    expect(evaluateBranch(morning, { clinic_hour: 8 })).toBe(true)
    expect(evaluateBranch(morning, { clinic_hour: 11 })).toBe(true)
    expect(evaluateBranch(morning, { clinic_hour: 12 })).toBe(false)
    expect(evaluateBranch(morning, { clinic_hour: 7 })).toBe(false)
  })

  it('midnight is hour 0, not missing', () => {
    expect(evaluateBranch({ conditions: [{ field: 'clinic_hour', op: 'lt', value: 8 }] }, { clinic_hour: 0 })).toBe(true)
  })

  it('reads as a time on the canvas', () => {
    const es = (_en: string, es: string) => es
    expect(conditionText(es, { field: 'clinic_hour', op: 'gte', value: 8 }, emptyLookup())).toBe('Desde las 8:00')
    expect(conditionText(es, { field: 'clinic_hour', op: 'lt', value: 12 }, emptyLookup())).toBe('Antes de las 12:00')
  })

  it('both are offered to patients and leads alike', () => {
    expect(conditionFieldDef('clinic_hour')?.subject).toBeUndefined()
    expect(conditionFieldDef('reply_text')?.subject).toBeUndefined()
  })
})

describe('whatsapp_undeliverable: a number the WhatsApp never reached', () => {
  const branch = { match: 'all' as const, conditions: [{ field: 'whatsapp_undeliverable', op: 'is_true' as const, value: '' }] }

  it('holds only when something was sent and every message failed', () => {
    expect(whatsappUndeliverable(['failed', 'failed', 'failed'])).toBe(true)
    // One got through: they can be reached on WhatsApp.
    expect(whatsappUndeliverable(['failed', 'delivered'])).toBe(false)
    // Not yet reported either way: treated as reaching them, so nobody is emailed twice.
    expect(whatsappUndeliverable(['sent'])).toBe(false)
    // Nothing sent: nothing failed.
    expect(whatsappUndeliverable([])).toBe(false)
  })

  it('sends a lead with no WhatsApp down "yes", and anyone else down "no"', () => {
    expect(evaluateBranch(branch, { whatsapp_undeliverable: whatsappUndeliverable(['failed', 'failed']) })).toBe(true)
    expect(evaluateBranch(branch, { whatsapp_undeliverable: whatsappUndeliverable(['read']) })).toBe(false)
    // A fact the engine could not read fails the test, as every condition does.
    expect(evaluateBranch(branch, {})).toBe(false)
  })

  it('is offered to patients and leads alike', () => {
    expect(conditionFieldDef('whatsapp_undeliverable')?.label).toEqual(['WhatsApp did not reach them', 'El WhatsApp no le llegó'])
    expect(conditionFieldDef('whatsapp_undeliverable')?.subject).toBeUndefined()
  })
})
