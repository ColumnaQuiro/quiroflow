import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, watch } from 'vue'
import { twoFactorSessionKey } from '../../composables/useTwoFactor'
import { planIncludesGrowth, staffSectionIncluded } from '../../utils/growthPlans'
import { accountRegion } from '../../utils/money'
import { DEFAULT_CLINIC_TIMEZONE } from '../../utils/clinicClock'

// The app's staff context (mobile/composables/usePractitionerContext.ts) is
// read once per signed-in person and kept for every tab. A staff member with
// two-factor signs in with the password first: the session is aal1 and the
// database hides their team_members row until the code is in, so the first
// read says "no team record". Kept for that user, it stayed: the Inbox said
// "Esta cuenta no está vinculada a una ficha de equipo" and My Day showed an
// empty day until the app was closed and opened again. Typing the code puts
// aal2 in the claims useSupabaseUser() holds, and that has to read again.

const USER = 'user-1'
type Claims = { sub: string; aal: string }

let claims: ReturnType<typeof ref<Claims | null>>
let atAal2: () => boolean
let teamMemberReads: number
// Lets a test hold a read open, to answer it after a later one.
let holdTeamMemberRead: Promise<void> | null

function fakeSupabase() {
  const teamMemberRow = { id: 'tm-1', account_id: 'acc-1', is_owner: true, full_name: 'Test Practitioner', photo_storage_path: null }
  function table(name: string) {
    const visible = atAal2()
    const chain = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      order: () => Promise.resolve({ data: visible ? [{ id: 'clinic-1', name: 'Clínica Demo', timezone: 'Europe/Madrid' }] : [], error: null }),
      maybeSingle: async () => {
        teamMemberReads++
        const hold = holdTeamMemberRead
        if (hold) await hold
        // Restrictive RLS: nothing at aal1, the row at aal2. Not an error.
        return { data: visible ? teamMemberRow : null, error: null }
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: visible && name === 'team_member_clinics' ? [{ clinic_id: 'clinic-1' }] : [], error: null }),
    }
    return chain
  }
  return {
    from: table,
    rpc: async () => ({ data: { permissions: {}, account: { name: 'Clínica Demo', region: 'es' }, subscription: null }, error: null }),
  }
}

async function settle() {
  for (let i = 0; i < 10; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

async function loadComposable() {
  vi.resetModules()
  const mod = await import('../../mobile/composables/usePractitionerContext')
  const scope = effectScope()
  const api = scope.run(() => mod.usePractitionerContext())!
  return { api, scope }
}

beforeEach(() => {
  claims = ref<Claims | null>({ sub: USER, aal: 'aal1' })
  atAal2 = () => claims.value?.aal === 'aal2'
  teamMemberReads = 0
  holdTeamMemberRead = null
  const supabase = fakeSupabase()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useSupabaseClient', () => supabase)
  vi.stubGlobal('useSupabaseUser', () => claims)
  vi.stubGlobal('twoFactorSessionKey', twoFactorSessionKey)
  vi.stubGlobal('planIncludesGrowth', planIncludesGrowth)
  vi.stubGlobal('staffSectionIncluded', staffSectionIncluded)
  vi.stubGlobal('accountRegion', accountRegion)
  vi.stubGlobal('DEFAULT_CLINIC_TIMEZONE', DEFAULT_CLINIC_TIMEZONE)
  const region = ref('es')
  vi.stubGlobal('useMoneyRegion', () => region)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the staff context after the second factor', () => {
  it('reads again once the code is in, instead of keeping the empty pre-code answer', async () => {
    const { api, scope } = await loadComposable()
    await settle()
    // Password only: the database showed no team record.
    expect(teamMemberReads).toBe(1)
    expect(api.context.value).toBeNull()

    // The code is typed: the session's claims go to aal2.
    claims.value = { sub: USER, aal: 'aal2' }
    await settle()

    expect(teamMemberReads).toBe(2)
    expect(api.context.value?.teamMemberId).toBe('tm-1')
    expect(api.context.value?.clinicId).toBe('clinic-1')
    expect(api.loading.value).toBe(false)
    scope.stop()
  })

  it('does not read again for the same user at the same level', async () => {
    const { api, scope } = await loadComposable()
    claims.value = { sub: USER, aal: 'aal2' }
    await settle()
    const reads = teamMemberReads
    // useSupabaseUser() gets a new claims object on every navigation.
    claims.value = { sub: USER, aal: 'aal2' }
    await settle()
    expect(teamMemberReads).toBe(reads)
    expect(api.context.value?.teamMemberId).toBe('tm-1')
    scope.stop()
  })

  it('keeps the post-code answer when the pre-code read answers last', async () => {
    let release!: () => void
    holdTeamMemberRead = new Promise<void>((resolve) => { release = resolve })
    const { api, scope } = await loadComposable()
    await settle()
    // The aal1 read is still out; the code goes in and a second read starts.
    holdTeamMemberRead = null
    claims.value = { sub: USER, aal: 'aal2' }
    await settle()
    expect(api.context.value?.teamMemberId).toBe('tm-1')
    // Now the pre-code read answers (empty, as RLS gave it at aal1)...
    release()
    await settle()
    // ...and is ignored.
    expect(api.context.value?.teamMemberId).toBe('tm-1')
    scope.stop()
  })
})

describe('twoFactorSessionKey', () => {
  it('changes when the session goes from aal1 to aal2', () => {
    expect(twoFactorSessionKey({ sub: USER, aal: 'aal1' })).not.toBe(twoFactorSessionKey({ sub: USER, aal: 'aal2' }))
  })
  it('is null with nobody signed in', () => {
    expect(twoFactorSessionKey(null)).toBeNull()
  })
})
