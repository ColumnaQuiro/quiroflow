import { describe, expect, it } from 'vitest'
import { bonoTemplateMatches, bonoTemplateSales, isBonoTemplateSort, sortBonoTemplates } from '../../utils/bonoTemplateOrder'

const bono = (id: string, name: string, session_count: number, price_cents: number, position: number | null = null) => ({ id, name, session_count, price_cents, position })

const list = [
  bono('b12', 'Bono 12 sesiones', 12, 48000, 1),
  bono('b24', 'Bono (24 sesiones) Familiar', 24, 84000),
  bono('fam', 'BONO FAMILIAR PERSONAL (12 visitas)', 12, 42000, 0),
  bono('dis', 'Bono discapacidad (12)', 12, 42000),
  bono('esp', 'Bono (6 sesiones) Especial', 6, 21000, 2),
]
const ids = (l: { id: string }[]) => l.map((b) => b.id)

describe('the order bonos are sold in', () => {
  it('by name, numbers in numeric order and punctuation ignored', () => {
    expect(ids(sortBonoTemplates(list, 'name'))).toEqual(['esp', 'b12', 'b24', 'dis', 'fam'])
  })

  it('by hand: placed ones first, then the never-placed ones by name', () => {
    expect(ids(sortBonoTemplates(list, 'custom'))).toEqual(['fam', 'b12', 'esp', 'b24', 'dis'])
  })

  it('most sold first, ties by name', () => {
    const sales = new Map([['fam', 6], ['b12', 3], ['dis', 3]])
    expect(ids(sortBonoTemplates(list, 'sold', sales))).toEqual(['fam', 'b12', 'dis', 'esp', 'b24'])
  })

  it('by price either way, and by sessions', () => {
    expect(ids(sortBonoTemplates(list, 'price_asc'))).toEqual(['esp', 'dis', 'fam', 'b12', 'b24'])
    expect(ids(sortBonoTemplates(list, 'price_desc'))).toEqual(['b24', 'b12', 'dis', 'fam', 'esp'])
    expect(ids(sortBonoTemplates(list, 'sessions'))).toEqual(['esp', 'dis', 'fam', 'b12', 'b24'])
  })

  it('does not reorder the list it was given', () => {
    const before = ids(list)
    sortBonoTemplates(list, 'price_desc')
    expect(ids(list)).toEqual(before)
  })

  it('reads only the orders the database allows', () => {
    expect(isBonoTemplateSort('sold')).toBe(true)
    expect(isBonoTemplateSort('newest')).toBe(false)
    expect(isBonoTemplateSort(null)).toBe(false)
  })
})

describe('what counts as a sale of a bono', () => {
  it('counts by template, and an imported sale by the name it was sold under', () => {
    const sales = bonoTemplateSales(list, [
      { package_id: 'fam', package_name: 'BONO FAMILIAR PERSONAL (12 visitas)' },
      { package_id: null, package_name: 'bono familiar personal (12 visitas) ' },
      { package_id: null, package_name: 'Bono 12 sesiones' },
      { package_id: 'deleted-template', package_name: 'Bono que ya no existe' },
      { package_id: null, package_name: null },
    ])
    expect(Object.fromEntries(sales)).toEqual({ fam: 2, b12: 1 })
  })
})

describe('finding a bono by typing', () => {
  it('matches every word, ignoring case and accents', () => {
    expect(bonoTemplateMatches('BONO FAMILIAR PERSONAL (12 visitas)', 'familiar 12')).toBe(true)
    expect(bonoTemplateMatches('Bono Jubilado mayor de 65 años (12)', 'anos jubilado')).toBe(true)
    expect(bonoTemplateMatches('Bono discapacidad (12)', 'familiar')).toBe(false)
    expect(bonoTemplateMatches('Bono discapacidad (12)', '   ')).toBe(true)
  })
})
