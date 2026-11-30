import { describe, expect, it } from 'vitest'
import { quirohiroPastedToken } from '../../server/utils/quirohiro'
import { importErrorText } from '../../utils/importErrorText'

// The Private Integration token a clinic pastes into Settings > Import >
// QuiroHiro. GoHighLevel now issues `pit-us-<uuid>`, which the old hex-only
// check refused, so a clinic using QuiroHiro could not connect at all. Every
// token here is made up.

const NEW_SHAPE = 'pit-us-00000000-1111-2222-3333-444444444444'
const OLD_SHAPE = 'pit-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

describe('quirohiroPastedToken', () => {
  it('accepts the region-prefixed tokens GoHighLevel issues now', () => {
    expect(quirohiroPastedToken(NEW_SHAPE)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken('pit-eu-00000000-1111-2222-3333-444444444444')).toEqual({ token: 'pit-eu-00000000-1111-2222-3333-444444444444' })
  })

  it('still accepts the older pit-<uuid> tokens', () => {
    expect(quirohiroPastedToken(OLD_SHAPE)).toEqual({ token: OLD_SHAPE })
    expect(quirohiroPastedToken(OLD_SHAPE.toUpperCase().replace('PIT-', 'pit-'))).toEqual({ token: OLD_SHAPE.toUpperCase().replace('PIT-', 'pit-') })
  })

  it('takes off what a copy and paste brings along', () => {
    expect(quirohiroPastedToken(`  ${NEW_SHAPE}\n`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`Bearer ${NEW_SHAPE}`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`bearer   ${NEW_SHAPE}`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`"${NEW_SHAPE}"`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`'${NEW_SHAPE}'`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`“${NEW_SHAPE}”`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`"Bearer ${NEW_SHAPE}"`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`\u200B${NEW_SHAPE}\u200D`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`\uFEFF${NEW_SHAPE}`)).toEqual({ token: NEW_SHAPE })
    expect(quirohiroPastedToken(`pit-us-00000000-1111-\u200C2222-3333-444444444444`)).toEqual({ token: NEW_SHAPE })
  })

  it('reads an empty paste as "keep the saved token"', () => {
    expect(quirohiroPastedToken('')).toEqual({ token: '' })
    expect(quirohiroPastedToken('  \u200B ')).toEqual({ token: '' })
    expect(quirohiroPastedToken('""')).toEqual({ token: '' })
  })

  it('refuses what is not a token', () => {
    for (const junk of ['hola', 'pit-', 'pit-short', '00000000-1111-2222-3333-444444444444', 'pk_test_123456789012345678901234', 'pit-us_0000000000000000000000000', 'https://app.quirohiro.io/v2/location/abc123']) {
      const result = quirohiroPastedToken(junk)
      expect(result, junk).toHaveProperty('error')
      expect((result as { error: string }).error).toMatch(/^That is not a Private Integration token/)
    }
  })

  it('names the old JWT API key for what it is', () => {
    const result = quirohiroPastedToken('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJmYWtlIjoidHJ1ZSJ9.ZmFrZXNpZ25hdHVyZQ')
    expect(result).toHaveProperty('error')
    expect((result as { error: string }).error).toMatch(/^That is GoHighLevel's old API key/)
  })
})

describe('importErrorText for QuiroHiro', () => {
  const es = (_en: string, es: string) => es
  const fallback = { en: 'The connection was not saved.', es: 'No se guardó la conexión.' }
  const fromServer = (statusMessage: string) => ({ data: { statusMessage } })

  it('puts the not-a-token refusal into Spanish', () => {
    const { error } = quirohiroPastedToken('hola') as { error: string }
    const text = importErrorText(fromServer(error), es, fallback)
    expect(text).toMatch(/^Eso no es el token de una integración privada/)
    expect(text).not.toContain('(')
  })

  it('puts the old-API-key refusal into Spanish', () => {
    const { error } = quirohiroPastedToken('eyJabc.def.ghi') as { error: string }
    expect(importErrorText(fromServer(error), es, fallback)).toMatch(/^Esa es la antigua clave API de QuiroHiro/)
  })

  it('puts QuiroHiro refusing the token into Spanish', () => {
    const text = importErrorText(fromServer('QuiroHiro refused the token: it may have been deleted or rotated. Create a new Private Integration in QuiroHiro and save its token again.'), es, fallback)
    expect(text).toMatch(/^QuiroHiro rechazó el token/)
  })

  it('puts a missing scope, a wrong location and a 404 into Spanish', () => {
    expect(importErrorText(fromServer('The QuiroHiro token is missing a permission this needs (/users/). Edit the Private Integration in QuiroHiro and tick these scopes: contacts.readonly.'), es, fallback)).toMatch(/^Al token de QuiroHiro le falta un permiso/)
    expect(importErrorText(fromServer('That token does not belong to this QuiroHiro location. Check the address you saved.'), es, fallback)).toMatch(/^Ese token no pertenece/)
    expect(importErrorText(fromServer('QuiroHiro has no /locations/abc for this location. Check the address you saved.'), es, fallback)).toMatch(/^QuiroHiro no encontró nada/)
    expect(importErrorText(fromServer('Paste the address of any QuiroHiro page while signed in: it looks like ...'), es, fallback)).toMatch(/^Pega la dirección de cualquier página de QuiroHiro/)
    expect(importErrorText(fromServer('Paste the Private Integration token as well.'), es, fallback)).toBe('Pega también el token de la integración privada.')
  })
})
