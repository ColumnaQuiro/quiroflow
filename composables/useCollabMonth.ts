import type { CollabLine, CollabPerson, CollabReserve, MonthResult } from '../utils/collabMonth'
import type { PayPlan } from '../utils/payPlan'

// The month of the collaborator accounts, as server/api/collaborators gives
// it: everything for an owner, their own lines and figures for anybody else.
// Shared by the web's reports and the app's.
export interface CollabMonthData {
  month: string
  lines: CollabLine[]
  people: CollabPerson[]
  reserve: CollabReserve | null
  provisionPct: number
  owner: boolean
  closedAt: string | null
  separateOwn: Record<string, boolean>
  /** Owners only: each person's plan that month, for the editor. */
  plans: Record<string, PayPlan>
  /** «Paciente propio» waiting for an owner: all of them, or one's own. */
  pendingOwn: number
  patients: Record<string, string>
  members: Record<string, string>
}
export interface CollabYearMonth { month: string; closed: boolean; reserveEndCents: number; result: MonthResult }

/** The app's bundle has no server of its own: the clinic's, with the session. */
export function useCollabApi() {
  const supabase = useSupabaseClient()
  const base = (useRuntimeConfig().public as { apiBase?: string }).apiBase ?? ''
  return async function call<R>(path: string, opts: { method?: 'POST'; body?: Record<string, unknown>; query?: Record<string, string> } = {}): Promise<R> {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    return (await $fetch(`${base}/api/collaborators/${path}` as string, { ...opts, headers: token ? { Authorization: `Bearer ${token}` } : {} } as never)) as R
  }
}

export function useCollabMonth(month: Ref<string>) {
  const call = useCollabApi()
  const data = ref<CollabMonthData | null>(null)
  const loading = ref(true)
  const failed = ref(false)
  let run = 0
  async function load() {
    const mine = ++run
    loading.value = true
    failed.value = false
    try {
      const r = await call<CollabMonthData>('month', { query: { month: month.value } })
      if (mine !== run) return
      data.value = r
    } catch {
      if (mine !== run) return
      data.value = null
      failed.value = true
    }
    loading.value = false
  }
  onMounted(load)
  watch(month, load)
  return { data, loading, failed, load }
}

/** ?month=YYYY-MM, so a link between these screens keeps the month. */
export function useMonthParam(initial: 'this' | 'last') {
  const route = useRoute()
  const router = useRouter()
  const d = new Date()
  const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`
  const fallback = key(new Date(d.getFullYear(), d.getMonth() - (initial === 'last' ? 1 : 0), 1))
  const asked = String(route.query.month ?? '')
  const month = ref(/^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : fallback)
  watch(month, (m) => void router.replace({ query: { ...route.query, month: m } }))
  return month
}

/** Words and figures the screens share. */
export function useCollabText() {
  const t = useT()
  const { labelFor } = usePaymentMethods()
  const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
  function monthName(month: string, opts: { year?: boolean } = {}) {
    const s = new Date(`${month}-15T12:00:00Z`).toLocaleDateString(locale.value, { month: 'long', ...(opts.year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    return s
  }
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  const monthTitle = (month: string) => capital(monthName(month, { year: true }))
  const monthOptions = computed(() => {
    const d = new Date()
    return Array.from({ length: 24 }, (_unused, i) => {
      const m = new Date(d.getFullYear(), d.getMonth() - i, 1)
      const id = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`
      return { id, name: monthTitle(id) }
    })
  })
  /** "4.000 €": a limit, without its cents when it has none. */
  const euros = (cents: number) => (cents % 100 ? formatMoney(cents) : formatMoney(cents).replace(/[.,]00(?!\d)/, ''))
  /** A figure in a table whose heading says it is money. */
  const plain = (cents: number) => formatMoney(cents).replace(/[^\d.,\-−]/g, '')
  const signed = (cents: number) => (cents > 0 ? `+${formatMoney(cents)}` : minus(-cents))
  const minus = (cents: number) => (cents > 0 ? `−${formatMoney(cents)}` : formatMoney(cents))
  const pct = (n: number) => `${String(n).replace('.', t('.', ','))} %`
  const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name
  const personName = (d: Pick<CollabMonthData, 'members'>, id: string | null) => (id ? (d.members[id] ?? '') : t('Nobody', 'Sin profesional'))
  return { t, labelFor, locale, monthName, monthTitle, capital, monthOptions, euros, plain, signed, minus, pct, firstName, personName }
}

export function downloadCsv(name: string, rows: string[][]) {
  // A cell a spreadsheet would run as a formula is kept as text.
  const safe = (v: string) => (/^[=+@\t\r]/.test(v) || (/^-/.test(v) && !/^-[\d.,]+$/.test(v)) ? `'${v}` : v)
  const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map((r) => r.map((c) => cell(safe(c))).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name}.csv`
  a.click()
  URL.revokeObjectURL(url)
}
