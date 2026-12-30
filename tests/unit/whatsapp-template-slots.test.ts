import { describe, expect, it } from 'vitest'
import { bodyForMeta, slotsAfterEdit, withClinicChoices } from '~/utils/whatsappTemplateDraft'
import { slotOrder, valuesInSlots } from '~/utils/whatsappTemplateSlots'

const FIVE = '{{1}} {{2}} {{3}} {{4}} {{5}}'

describe('The blanks left in a WhatsApp template', () => {
  it('go by position until some are taken out, or when what was kept no longer fits', () => {
    expect(slotOrder(3, null)).toEqual([1, 2, 3])
    expect(slotOrder(3, [1, 3])).toEqual([1, 2, 3])
    expect(valuesInSlots(['a', 'b', 'c'], 2, [1, 3])).toEqual(['a', 'c'])
  })

  it('are renumbered for Meta wherever they are in the text, with their own samples', () => {
    expect(bodyForMeta('Con {{ 5 }}, {{1}}: {{3}} y {{5}}', ['A', 'B', 'C', 'D', 'E'])).toEqual({ text: 'Con {{3}}, {{1}}: {{2}} y {{3}}', examples: ['A', 'C', 'E'] })
  })

  it('keep their meaning through one edit after another', () => {
    const once = slotsAfterEdit(FIVE, '{{1}} {{2}} {{3}} {{5}}', null)
    expect(once).toEqual([1, 2, 3, 5])
    // Meta now has them as 1..4; the time goes too.
    expect(slotsAfterEdit('{{1}} {{2}} {{3}} {{4}}', '{{1}} {{2}} {{4}}', once)).toEqual([1, 2, 5])
  })

  it('give back what was taken out when one is added again', () => {
    expect(slotsAfterEdit('{{1}} {{2}} {{3}} {{4}}', FIVE, [1, 2, 3, 5])).toEqual([1, 2, 3, 5, 4])
    expect(slotsAfterEdit('{{1}} {{2}}', '{{1}} {{2}} {{3}}', null)).toBeUndefined()
  })

  it('leave the clinic’s own choices where they were', () => {
    expect(withClinicChoices({ slots: [1, 3] }, { body: ['first_name', 'time', 'date'], slots: [1, 2] })).toEqual({ slots: [1, 3], body: ['first_name', 'time', 'date'] })
  })
})
