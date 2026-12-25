import { describe, expect, it } from 'vitest'
import { whoAnswersLabel } from '../../utils/inboxWhoAnswers'

// Who answers a conversation, as its header and its row in the list say it.
describe('whoAnswersLabel', () => {
  const es = (_en: string, words: string) => words
  const label = (state: 'none' | 'handling' | 'paused' | 'needs_human', by: string | null = null, quiet = false) =>
    whoAnswersLabel({ state, by }, 'Sara Molina', es, quiet)

  it('names the receptionist until a person has it', () => {
    expect(label('none')).toBe('Responde la IA')
    expect(label('handling')).toBe('Responde la IA')
    expect(label('handling', null, true)).toBe('IA parada')
  })

  it('tells yours from a colleague\'s, and from one nobody signed', () => {
    expect(label('paused', 'Sara Molina')).toBe('Respondes tú')
    expect(label('paused', 'Inés Ramos')).toBe('Responde Inés')
    expect(label('paused')).toBe('Responde el equipo')
  })

  it('says it is your turn when the receptionist asked for a person', () => {
    expect(label('needs_human', null, true)).toBe('Te toca a ti')
  })
})
