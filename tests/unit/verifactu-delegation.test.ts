import { describe, it, expect } from 'vitest'
import {
  type DelegationFacts,
  addWorkingDays,
  delegationAlertsDue,
  delegationState,
  nifIsCompany,
  recordsAlertSilenced,
  representationAnnex,
  splitFiscalAddress,
} from '../../utils/verifactuDelegation'

// "QuiroFlow envía por ti" by signed document: where it stands, who is chased
// and when, and the document a clinic signs.
describe('VeriFactu delegation by signed document', () => {
  const asked = (over: Partial<DelegationFacts> = {}): DelegationFacts => ({
    route: 'colaboracion_social',
    requestedAt: '2027-01-04T09:00:00Z', // a Monday
    signedDocumentUploadedAt: null,
    acceptedAt: null,
    returnedAt: null,
    ...over,
  })

  describe('state', () => {
    it('is to sign until a document is uploaded, then in review, then confirmed', () => {
      expect(delegationState(asked())).to.eq('to-sign')
      expect(delegationState(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z' }))).to.eq('in-review')
      expect(delegationState(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', acceptedAt: '2027-01-06T10:00:00Z' }))).to.eq('confirmed')
    })

    it('is returned when QuiroFlow sent it back, whatever was uploaded', () => {
      expect(delegationState(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', returnedAt: '2027-01-06T10:00:00Z' }))).to.eq('returned')
    })

    it('treats an apoderamiento as in review until confirmed: it has no document', () => {
      expect(delegationState(asked({ route: 'apoderamiento' }))).to.eq('in-review')
    })
  })

  describe('the 15-minute record alert', () => {
    it('is silent only while a document waits for QuiroFlow', () => {
      expect(recordsAlertSilenced(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z' }))).to.eq(true)
      expect(recordsAlertSilenced(asked())).to.eq(false)
      expect(recordsAlertSilenced(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', returnedAt: '2027-01-06T10:00:00Z' }))).to.eq(false)
      expect(recordsAlertSilenced(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', acceptedAt: '2027-01-06T10:00:00Z' }))).to.eq(false)
      expect(recordsAlertSilenced(null)).to.eq(false)
    })
  })

  describe('reminders', () => {
    it('reminds the clinic three days after choosing QuiroFlow with nothing uploaded, once', () => {
      expect(delegationAlertsDue(asked(), new Date('2027-01-07T08:59:00Z'), new Set())).to.deep.eq([])
      const due = delegationAlertsDue(asked(), new Date('2027-01-07T09:00:00Z'), new Set())
      expect(due).to.deep.eq([{ kind: 'upload-reminder', key: 'upload-reminder:2027-01-04T09:00:00Z' }])
      expect(delegationAlertsDue(asked(), new Date('2027-01-08T09:00:00Z'), new Set([due[0]!.key]))).to.deep.eq([])
    })

    it('counts a returned document from the return, with a reminder of its own', () => {
      const returned = asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', returnedAt: '2027-01-06T10:00:00Z' })
      expect(delegationAlertsDue(returned, new Date('2027-01-09T10:00:00Z'), new Set(['upload-reminder:2027-01-04T09:00:00Z']))).to.deep.eq([
        { kind: 'upload-reminder', key: 'upload-reminder:2027-01-06T10:00:00Z' },
      ])
    })

    it('tells QuiroFlow after more than two working days in review, skipping the weekend', () => {
      // Uploaded Thursday 10:00: two working days end Monday 10:00.
      const review = asked({ signedDocumentUploadedAt: '2027-01-07T10:00:00Z' })
      expect(delegationAlertsDue(review, new Date('2027-01-10T12:00:00Z'), new Set())).to.deep.eq([])
      expect(delegationAlertsDue(review, new Date('2027-01-11T10:01:00Z'), new Set())).to.deep.eq([{ kind: 'review', key: 'review:2027-01-07T10:00:00Z' }])
    })

    it('chases nobody once confirmed, nor for an apoderamiento', () => {
      const late = new Date('2027-02-01T00:00:00Z')
      expect(delegationAlertsDue(asked({ signedDocumentUploadedAt: '2027-01-05T10:00:00Z', acceptedAt: '2027-01-05T12:00:00Z' }), late, new Set())).to.deep.eq([])
      expect(delegationAlertsDue(asked({ route: 'apoderamiento' }), late, new Set())).to.deep.eq([])
    })

    it('adds working days over a weekend', () => {
      expect(addWorkingDays(new Date('2027-01-08T10:00:00Z'), 2).toISOString()).to.eq('2027-01-12T10:00:00.000Z')
    })
  })

  describe('the document', () => {
    it('tells a company from a person by its NIF', () => {
      expect(nifIsCompany('B12345678')).to.eq(true)
      expect(nifIsCompany('12345678Z')).to.eq(false)
      expect(nifIsCompany('X1234567L')).to.eq(false)
    })

    it('guesses street, number and town from one address line', () => {
      expect(splitFiscalAddress('Calle Mayor 12, 46001 Valencia')).to.deep.eq({ street: 'Calle Mayor', number: '12', town: 'Valencia' })
      expect(splitFiscalAddress('')).to.deep.eq({ street: '', number: '', town: '' })
    })

    const annex = (company: boolean) =>
      representationAnnex({
        company,
        legalName: 'Clínica Ejemplo S.L.',
        nif: 'B12345678',
        town: 'Valencia',
        street: 'Calle Mayor',
        number: '12',
        signerName: 'Ana Prueba Ruiz',
        signerNif: '12345678Z',
        signerTown: '',
        signerStreet: '',
        signerNumber: '',
        platformName: 'Plataforma Prueba S.L.',
        platformNif: 'B87654321',
        place: 'Valencia',
        date: new Date(2027, 0, 4),
      })

    it('fills Anexo I for a company, naming who signs and who represents it', () => {
      const text = annex(true).sections.flatMap((s) => s.paragraphs).join('\n')
      expect(text).to.contain('La Entidad (razón social) Clínica Ejemplo S.L. NIF B12345678')
      expect(text).to.contain('don/doña Ana Prueba Ruiz como representante legal')
      expect(text).to.contain('Otorga su representación a Plataforma Prueba S.L., NIF B87654321')
      expect(annex(true).place).to.eq('En Valencia a 4 de enero de 2027')
    })

    it('leaves the blanks it cannot fill as dots, and keeps the fixed text', () => {
      const text = annex(true).sections.flatMap((s) => s.paragraphs).join('\n')
      expect(text).to.match(/domicilio fiscal en \(municipio\) \.{5,}/)
      expect(text).to.contain('La presente autorización se circunscribe al mencionado envío electrónico')
    })

    it('uses the person paragraph for a self-employed clinic', () => {
      const first = annex(false).sections[0]!.paragraphs[0]!
      expect(first.startsWith('Don/doña Ana Prueba Ruiz NIF 12345678Z')).to.eq(true)
      expect(first).not.to.contain('La Entidad')
    })
  })
})
