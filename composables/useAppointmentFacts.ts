// The facts the hover card and the appointment panel's header both state
// about a visit, in the same order: how many visits the patient has had,
// their next one, which visits they still owe for, and how often this one was
// moved. The panel repeats the hover card on purpose -- on a touch screen
// there is no hover card, and nothing it says may be lost.
//
// Cached per appointment for the page's life, so hovering a block and then
// opening it does not load them twice. refresh() after a
// write that changes any of them.

import type { AppointmentOpenPart } from './useAppointmentOpen'

export interface UnpaidVisit {
  invoiceId: string
  totalCents: number
  /** When the visit was, or when it was charged if it has no visit. */
  at: string
  typeName: string | null
}
export interface RescheduleFact {
  from: string
  to: string
  at: string
}
export interface AppointmentFacts {
  visits: number
  nextVisitAt: string | null
  unpaid: UnpaidVisit[]
  reschedules: RescheduleFact[]
  phone: string | null
}

const cache = new Map<string, Ref<AppointmentFacts | null>>()

export function useAppointmentFacts(
  appointment: MaybeRefOrGetter<{ id: string; patient_id: string } | null>,
  // The hover card asks for the facts alone: hovering is not opening, and the
  // rest of what a visit's window reads would be wasted on it.
  opts: { parts?: AppointmentOpenPart[] } = {},
) {
  const open = useAppointmentOpen()
  const facts = ref<AppointmentFacts | null>(null)

  async function load(force = false) {
    const a = toValue(appointment)
    if (!a) {
      facts.value = null
      return
    }
    const cached = cache.get(a.id)
    if (cached?.value && !force) {
      facts.value = cached.value
      return
    }
    // One request with everything else the visit's window reads
    // (useAppointmentOpen); a refresh after a write reads the facts alone. A
    // failed read states nothing, as the five requests it replaced did.
    const data = await open.load(a.id, force ? { parts: ['facts'], fresh: true } : { parts: opts.parts }).catch(() => null)
    const f = data?.facts ?? null
    // The appointment may have changed while those were in flight.
    if (toValue(appointment)?.id !== a.id) return
    const value: AppointmentFacts = {
      visits: f?.visits ?? 0,
      nextVisitAt: f?.next_visit_at ?? null,
      unpaid: (f?.unpaid ?? []).map((i) => ({
        invoiceId: i.id,
        totalCents: i.total_cents,
        at: i.appointments?.starts_at ?? i.created_at,
        typeName: i.appointments?.appointment_types?.name ?? null,
      })),
      reschedules: (f?.reschedules ?? []).map((m) => ({ from: m.from_starts_at, to: m.to_starts_at, at: m.created_at })),
      phone: data?.patient?.phone?.number ?? null,
    }
    facts.value = value
    // Kept only when it was read: a failed read is asked again next time.
    if (!data) return
    let slot = cache.get(a.id)
    if (!slot) {
      slot = ref(null)
      cache.set(a.id, slot)
    }
    slot.value = value
  }

  watch(() => toValue(appointment)?.id, () => load(), { immediate: true })

  return { facts, refresh: () => load(true) }
}
