import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Informes › Facturas awaits its facturas and only then calls ensureLoaded().
// During SSR the Nuxt instance is gone after that await, so ensureLoaded()
// calling useSupabaseClient() itself threw [NUXT_E1001] and the report showed
// as failed (Sentry JAVASCRIPT-NUXT-3S, 14 Dec 2026). The client is taken in
// usePaymentMethods(), which runs in setup, and handed in.
describe('usePaymentMethods().ensureLoaded', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'composables', 'usePaymentMethods.ts'), 'utf8')

  it('resolves no composable of its own, so it can be awaited after anything', () => {
    const body = src.slice(src.indexOf('async function ensureLoaded('), src.indexOf('export function usePaymentMethods'))
    const code = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
    expect([...code.matchAll(/\buse[A-Z]\w*(?=\s*\()/g)].map((m) => m[0])).toEqual([])
  })

  it('takes the client in setup', () => {
    const fn = src.slice(src.indexOf('export function usePaymentMethods'))
    expect(fn).toMatch(/const supabase = useSupabaseClient<Database>\(\)/)
    expect(fn).toMatch(/ensureLoaded: \(\) => ensureLoaded\(supabase\)/)
  })
})
