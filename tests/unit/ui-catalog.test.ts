import { describe, it, expect } from 'vitest'
import { compileCatalog, translateWithCatalog } from '../../utils/uiCatalog'

// Portuguese and German are looked up by the English that t(en, es) was
// given -- which, for a template literal, arrives already interpolated.
describe('Interface catalog lookup', () => {
  const cat = compileCatalog({
    s: { Save: 'Guardar', 'en-GB': 'pt-PT' },
    p: {
      'Hello {0}': 'Olá {0}',
      '{0} of {1} left': 'Faltam {0} de {1}',
      'Moved {0} {1}': 'Reagendada {0} {1|time=vez|times=vezes}',
      '{0} {1}': '{0} {1|visit=consulta|visits=consultas}',
      'Close the plan. Back in Recalls in {0} {1}.': 'Fechar o plano. Volta às Reativações daqui a {0} {1|month=mês|months=meses}.',
      'Import {0} {1}': 'Importar {0} {1|note=nota|notes=notas}',
      'Import {0} care {1}': 'Importar {0} {1|plan=plano|plans=planos} de tratamento',
      '{0} · {1}': '{1} · {0}',
      'Bad {0}': 'Mau {3}',
    },
  })
  const tr = (en: string) => translateWithCatalog(cat, en)

  it('finds plain strings exactly', () => {
    expect(tr('Save')).to.eq('Guardar')
    expect(tr('en-GB')).to.eq('pt-PT')
  })

  it('matches an interpolated string back to its pattern and keeps the values', () => {
    expect(tr('Hello Ana María')).to.eq('Olá Ana María')
    expect(tr('3 of 10 left')).to.eq('Faltam 3 de 10')
  })

  it('maps an English word captured in a placeholder through its word list', () => {
    expect(tr('Moved 1 time')).to.eq('Reagendada 1 vez')
    expect(tr('Moved 4 times')).to.eq('Reagendada 4 vezes')
    expect(tr('Close the plan. Back in Recalls in 2 months.')).to.eq('Fechar o plano. Volta às Reativações daqui a 2 meses.')
  })

  it('lets a pattern of only placeholders match nothing but the words it lists', () => {
    expect(tr('3 visits')).to.eq('3 consultas')
    expect(tr('Ana López')).to.eq('Ana López')
  })

  it('prefers the more specific pattern', () => {
    expect(tr('Import 2 care plans')).to.eq('Importar 2 planos de tratamento')
    expect(tr('Import 5 notes')).to.eq('Importar 5 notas')
  })

  it('ignores patterns with nothing to translate, and translations using placeholders the English lacks', () => {
    expect(tr('a · b')).to.eq('a · b')
    expect(tr('Bad thing')).to.eq('Bad thing')
  })

  // The error page once read "... tell us ab Help." in German: nobody had
  // translated its sentence, and '{0} from {1}' matched the middle of it.
  describe('a sentence nobody translated', () => {
    const loose = compileCatalog({
      s: {},
      p: {
        '{0} from {1}': '{0} ab {1}',
        '{0} and {1}': '{0} und {1}',
        '{0} day{1}': '{0} Tag{1|=|s=e}',
        'Add {0}': '{0} hinzufügen',
        'with {0}': 'mit {0}',
        'Not saved: {0}': 'Nicht gespeichert: {0}',
        'only if «{0}»': 'nur wenn «{0}»',
        '{0} h after {1}': '{0} h nach {1|the visit=der Behandlung}',
        'Could not read {0} from the file': '{0} konnte nicht aus der Datei gelesen werden',
      },
    })
    const de = (en: string) => translateWithCatalog(loose, en)

    it('stays whole in English instead of matching a short pattern', () => {
      for (const en of [
        'This page could not load. Try again; if it keeps happening, tell us from Help.',
        'Files come from PracticeHub. Nothing is sent from Settings.',
        'Your clinic and its team',
        'Everything that happened in the last 30 days',
        'Add the legal name',
      ]) expect(de(en)).to.eq(en)
    })

    it('still matches what a short pattern is meant for', () => {
      expect(de('Sra. López from 9:00')).to.eq('Sra. López ab 9:00')
      expect(de('Dr. García and Ana')).to.eq('Dr. García und Ana')
      expect(de('3 days')).to.eq('3 Tage')
      expect(de('Add Clínica do Porto')).to.eq('Clínica do Porto hinzufügen')
      expect(de('with Ana and Luis')).to.eq('mit Ana and Luis')
    })

    it('leaves alone a value that is announced, listed or in a longer pattern', () => {
      expect(de('Not saved: the connection was lost. Try again.')).to.eq('Nicht gespeichert: the connection was lost. Try again.')
      expect(de('only if «Is this your first visit?»')).to.eq('nur wenn «Is this your first visit?»')
      expect(de('24 h after the visit')).to.eq('24 h nach der Behandlung')
      expect(de('Could not read notes from Ana from the file')).to.eq('notes from Ana konnte nicht aus der Datei gelesen werden')
    })
  })

  it('shows anything it does not know in English', () => {
    expect(tr('Something new')).to.eq('Something new')
  })
})
