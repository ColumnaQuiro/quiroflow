import { describe, it, expect } from 'vitest'
import { languageFromAcceptLanguage, languageOfTag } from '../../utils/uiLanguage'

// The server picks a first visit's language from Accept-Language; the client
// picks it from navigator.languages[0]. A browser builds the header from that
// same list, so for a page not to switch language as it hydrates, the header
// has to come out the way its first entry would.
describe('Interface language from the browser', () => {
  it('is Spanish, Portuguese or German for any tag of those, English for anything else', () => {
    for (const tag of ['es', 'es-ES', 'ES-es', 'es-419']) expect(languageOfTag(tag), tag).to.eq('es')
    for (const tag of ['pt', 'pt-PT', 'pt-BR', 'pt_PT']) expect(languageOfTag(tag), tag).to.eq('pt')
    for (const tag of ['de', 'de-DE', 'de-AT', 'de-CH']) expect(languageOfTag(tag), tag).to.eq('de')
    for (const tag of ['en-GB', 'fr', 'desi', 'esperanto', 'cat', '', undefined]) expect(languageOfTag(tag), String(tag)).to.eq('en')
  })

  // Spain's other languages: anyone whose phone is in one of them reads the
  // Spanish the clinic wrote, and an English page over that text is what
  // Chrome turned into half Spanish, half Catalan.
  it('is Spanish for Catalan, Galician and Basque', () => {
    for (const tag of ['ca', 'ca-ES', 'ca-ES-valencia', 'CA_es', 'gl-ES', 'eu-ES']) expect(languageOfTag(tag), tag).to.eq('es')
    expect(languageFromAcceptLanguage('ca-ES,ca;q=0.9,es;q=0.8,en;q=0.7')).to.eq('es')
  })

  it("reads a browser's header the way navigator.languages[0] reads", () => {
    // What Chrome sends for languages ['es-ES', 'es', 'en'].
    expect(languageFromAcceptLanguage('es-ES,es;q=0.9,en;q=0.8')).to.eq('es')
    expect(languageFromAcceptLanguage('en-GB,en;q=0.9,es;q=0.8')).to.eq('en')
    // French first: the client says English for it, so the server must too.
    expect(languageFromAcceptLanguage('fr-FR,fr;q=0.9,es;q=0.8')).to.eq('en')
    // Catalan first: Spanish on both sides.
    expect(languageFromAcceptLanguage('ca-ES,ca;q=0.9,es;q=0.8')).to.eq('es')
    expect(languageFromAcceptLanguage('pt-PT,pt;q=0.9,en;q=0.8')).to.eq('pt')
    expect(languageFromAcceptLanguage('de-DE,de;q=0.9,en;q=0.8')).to.eq('de')
  })

  it('goes by q-value, not position, and earliest among equals', () => {
    expect(languageFromAcceptLanguage('en;q=0.5, es;q=0.9')).to.eq('es')
    expect(languageFromAcceptLanguage('es, en')).to.eq('es')
    expect(languageFromAcceptLanguage('en;q=0.8, es;q=0.8')).to.eq('en')
  })

  it('ignores refused and wildcard entries', () => {
    expect(languageFromAcceptLanguage('en;q=0, es;q=0.5')).to.eq('es')
    expect(languageFromAcceptLanguage('*, es;q=0.5')).to.eq('es')
  })

  it('is English with no usable header', () => {
    for (const header of [undefined, null, '', '*', ' , ']) expect(languageFromAcceptLanguage(header), String(header)).to.eq('en')
  })
})
