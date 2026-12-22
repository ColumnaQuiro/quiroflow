import { Capacitor } from '@capacitor/core'
import type { NuxtApp } from '#app'

// Tap to Pay: the phone itself takes the card, through Stripe Terminal
// (@capacitor-community/stripe-terminal), on the clinic's own Stripe account.
// The server side is server/utils/stripeTerminal.ts; Settings > Payments
// switches it on per clinic.
//
// The flow, once per charge:
//   1. the Terminal SDK is initialised once per app run. It asks for a
//      connection token through an event, answered here with the staff
//      member's own session (/api/terminal/connection-token) -- never through
//      the plugin's tokenProviderEndpoint, which sends no credentials;
//   2. the phone is connected as the reader, under the clinic's Terminal
//      location (kept connected between charges);
//   3. the server opens the charge for what the receipt still owes
//      (/api/terminal/payment-intent) -- the amount is never the app's;
//   4. the card is collected and confirmed on the phone;
//   5. the server reads the charge back from Stripe and records it
//      (/api/terminal/record). If the app dies before that, Stripe's webhook
//      records it instead: both go through the same function, keyed by the
//      charge, so it is written once.
//
// Android 13+, and iPhone XS or later where the build carries Apple's
// entitlement (com.apple.developer.proximity-reader.payment.acceptance).
// Apple has granted the development one, which only the Debug build signs
// with (ios/App/App/App.debug.entitlements); an App Store build cannot carry
// it until the distribution one is granted, so iPhone is offered only when
// runtimeConfig.public.tapToPayIphone says the build has it. On iPhone Apple
// asks each clinic's owner to accept its Tap to Pay terms, with an Apple ID,
// the first time a phone connects; the SDK shows that itself.

export interface TerminalLocation {
  clinicId: string
  locationId: string
  livemode: boolean
}
interface TerminalSetup {
  merchantDisplayName: string
  locations: TerminalLocation[]
}

export const tapToPayPlatform = (iphone: boolean) => {
  if (!Capacitor.isNativePlatform()) return false
  const platform = Capacitor.getPlatform()
  return platform === 'android' || (platform === 'ios' && iphone)
}
/** On iPhone the feature has to be called by Apple's own name. */
export const onIphone = () => Capacitor.getPlatform() === 'ios'

// Once per app run: the SDK is a singleton and is initialised in one mode.
let initializing: Promise<void> | null = null
let initializedTest: boolean | null = null
// The Nuxt app the token event answers through: the event arrives outside any
// component, where useStaffFetch cannot find the Supabase client by itself.
let tokenNuxtApp: NuxtApp | null = null

async function terminalPlugin() {
  return await import('@capacitor-community/stripe-terminal')
}

async function ensureInitialized(isTest: boolean) {
  if (initializing && initializedTest === isTest) return initializing
  // Already running in the other mode: the SDK cannot be initialised twice.
  // A clinic moving between test and live mode restarts the app once.
  if (initializing && initializedTest !== isTest) throw new Error('restart')
  initializedTest = isTest
  initializing = (async () => {
    const { StripeTerminal, TerminalEventsEnum } = await terminalPlugin()
    await StripeTerminal.addListener(TerminalEventsEnum.RequestedConnectionToken, async () => {
      const app = tokenNuxtApp
      if (!app) return
      const { secret } = await app.runWithContext(() => useStaffFetch<{ secret: string }>('/api/terminal/connection-token', { method: 'POST' }))
      await StripeTerminal.setConnectionToken({ token: secret })
    })
    await StripeTerminal.initialize({ isTest })
  })().catch((err) => {
    initializing = null
    initializedTest = null
    throw err
  })
  return initializing
}

export type TapToPayStep = 'idle' | 'connecting' | 'waiting' | 'processing' | 'done'

export function useTapToPay() {
  const t = useT()
  tokenNuxtApp = useNuxtApp()
  const iphone = useRuntimeConfig().public.tapToPayIphone === true

  const setup = ref<TerminalSetup | null>(null)
  const step = ref<TapToPayStep>('idle')
  const error = ref('')
  let openIntentId: string | null = null

  /** Whether the clinic has Tap to Pay on, read once per sheet. Nothing on web, or on an iPhone build without the entitlement. */
  async function load() {
    if (!tapToPayPlatform(iphone)) return
    try {
      setup.value = await useStaffFetch<TerminalSetup>('/api/terminal/setup')
    } catch {
      setup.value = null
    }
  }

  /** The location a visit at this clinic charges under; the only one when the clinic has one. */
  function locationFor(clinicId: string | null | undefined): TerminalLocation | null {
    const all = setup.value?.locations ?? []
    return all.find((l) => l.clinicId === clinicId) ?? (all.length === 1 ? all[0]! : null)
  }

  // The SDK's words are for developers; the ones a practitioner can act on
  // are said here, the rest shown as they come.
  function explain(err: unknown): string {
    const raw = String((err as { message?: string })?.message ?? err ?? '')
    if (raw === 'restart') return t('Close and reopen the app to take this payment.', 'Cierra y vuelve a abrir la app para cobrar.')
    if (/INSECURE_ENVIRONMENT|developer options|debug/i.test(raw)) {
      return t(
        'Tap to Pay does not work while Developer options or USB debugging are on. Turn them off in the phone settings.',
        'Tap to Pay no funciona con las Opciones de desarrollador o la depuración USB activadas. Desactívalas en los ajustes del teléfono.',
      )
    }
    if (/UNSUPPORTED|not supported|NFC|passcode|iOS version/i.test(raw)) {
      if (onIphone()) {
        return t(
          'This iPhone cannot take Tap to Pay. It needs an iPhone XS or later, on an up-to-date iOS, with a passcode set.',
          'Este iPhone no puede cobrar con Tap to Pay. Necesita un iPhone XS o posterior, con iOS actualizado y un código de desbloqueo.',
        )
      }
      return t(
        'This phone cannot take Tap to Pay. It needs Android 13 or newer, with NFC turned on.',
        'Este teléfono no puede cobrar con Tap to Pay. Necesita Android 13 o posterior, con el NFC activado.',
      )
    }
    if (/location|permission/i.test(raw)) {
      return t('Tap to Pay needs the location permission. Allow it in the phone settings.', 'Tap to Pay necesita el permiso de ubicación. Actívalo en los ajustes del teléfono.')
    }
    if (/cancel/i.test(raw)) return ''
    return raw || t('The payment could not be taken.', 'No se pudo cobrar.')
  }

  async function cancelOpenIntent() {
    const id = openIntentId
    openIntentId = null
    if (id) await useStaffFetch('/api/terminal/cancel', { method: 'POST', body: { paymentIntentId: id } }).catch(() => {})
  }

  /**
   * Takes what the receipt still owes by Tap to Pay. True when it was
   * recorded; false with `error` set (empty when the practitioner cancelled).
   */
  async function charge(invoiceId: string, location: TerminalLocation): Promise<boolean> {
    if (step.value !== 'idle' && step.value !== 'done') return false
    error.value = ''
    step.value = 'connecting'
    try {
      await ensureInitialized(!location.livemode)
      const { StripeTerminal, TerminalConnectTypes } = await terminalPlugin()

      const { reader } = await StripeTerminal.getConnectedReader()
      if (!reader || reader.locationId !== location.locationId) {
        if (reader) await StripeTerminal.disconnectReader().catch(() => {})
        const { readers } = await StripeTerminal.discoverReaders({ type: TerminalConnectTypes.TapToPay, locationId: location.locationId })
        const phone = readers[0]
        if (!phone) throw new Error('UNSUPPORTED')
        await StripeTerminal.connectReader({ reader: phone, autoReconnectOnUnexpectedDisconnect: true, merchantDisplayName: setup.value?.merchantDisplayName })
      }

      const intent = await useStaffFetch<{ id: string; clientSecret: string }>('/api/terminal/payment-intent', { method: 'POST', body: { invoiceId } })
      openIntentId = intent.id
      step.value = 'waiting'
      await StripeTerminal.collectPaymentMethod({ paymentIntent: intent.clientSecret })
      step.value = 'processing'
      await StripeTerminal.confirmPaymentIntent()
      openIntentId = null

      // Read back from Stripe and recorded. A card still settling is retried
      // briefly; past that the webhook records it when Stripe says so.
      for (let attempt = 0; attempt < 4; attempt++) {
        const result = await useStaffFetch<{ recorded: boolean; status: string }>('/api/terminal/record', { method: 'POST', body: { paymentIntentId: intent.id } })
        if (result.recorded) {
          step.value = 'done'
          return true
        }
        if (result.status !== 'processing') throw new Error(t('The card was not charged.', 'No se ha cobrado la tarjeta.'))
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
      error.value = t(
        'The card was accepted and the payment is still being confirmed. It will appear on the receipt in a moment.',
        'La tarjeta se ha aceptado y el pago se está confirmando. Aparecerá en el recibo en un momento.',
      )
      step.value = 'idle'
      return false
    } catch (err) {
      await cancelOpenIntent()
      error.value = explain(err)
      step.value = 'idle'
      return false
    }
  }

  /** The practitioner pressed Cancel while the phone waited for a card. */
  async function cancel() {
    if (step.value !== 'waiting') return
    const { StripeTerminal } = await terminalPlugin()
    await StripeTerminal.cancelCollectPaymentMethod().catch(() => {})
  }

  return { setup, load, locationFor, charge, cancel, step, error }
}

/**
 * Tap to Pay as one more way to pay in the agenda's checkout sheet
 * (components/VisitCheckoutSheet.vue): offered on the phone where the clinic
 * has it on for the visit's clinic, picked like a method, and charged by the
 * sheet's run() through `chargeByTap` instead of processCheckout.
 */
export function useCheckoutTapToPay(co: ReturnType<typeof useVisitCheckout>, opts: { clinicId: () => string | null | undefined; onWritten: () => void }) {
  const t = useT()
  const tap = useTapToPay()
  onMounted(() => void tap.load())
  const location = computed(() => tap.locationFor(opts.clinicId()))
  const offered = computed(() => !!location.value && co.canTakeMoney.value && !co.ahead.value)
  const picked = ref(false)
  const chosen = computed(() => picked.value && offered.value && co.checkoutChoice.value === 'money' && !co.splitting.value)
  /** A plain method tile is ticked only while Tap to Pay is not. */
  const methodPicked = (key: string) => co.checkoutChoice.value === 'money' && co.checkoutMethod.value === key && !chosen.value
  function pickMoneyMethod(key: string) {
    picked.value = false
    co.pickMethod(key)
  }
  function pickTap() {
    // Recorded as a card payment: the method under it is 'card'.
    co.pickMethod(co.paymentMethods.value.find((m) => m.key === 'card')?.key ?? co.checkoutMethod.value)
    picked.value = true
  }
  const status = computed(() => {
    if (tap.step.value === 'connecting') return t('Getting the phone ready…', 'Preparando el teléfono…')
    if (tap.step.value === 'waiting') return t('Hold the card, phone or watch against the back of this phone.', 'Acerca la tarjeta, el móvil o el reloj a la parte de atrás de este teléfono.')
    if (tap.step.value === 'processing') return t('Confirming the payment…', 'Confirmando el pago…')
    return ''
  })
  // Everything up to the card as the money path does it, then the card on
  // the phone, then the visit completed as a payment at the desk would be.
  async function chargeByTap(): Promise<boolean> {
    const target = await co.prepareCardCharge()
    if (target === null) {
      tap.error.value = co.error.value || t('Could not charge the visit.', 'No se ha podido cobrar la visita.')
      return false
    }
    // The receipt is raised: whatever happens to the card, the caller reloads.
    opts.onWritten()
    if (target !== 'settled' && !(await tap.charge(target, location.value!))) return false
    await co.finishCardTaken()
    return !co.error.value
  }
  // Apple's name for it on iPhone is a condition of the entitlement, in its
  // own wording per language (Tap to Pay on iPhone App Requirements, v1.8).
  const label = computed(() => (onIphone() ? t('Tap to Pay on iPhone', 'Tap to Pay en iPhone') : t('Tap to Pay on this phone', 'Tap to Pay en este teléfono')))
  return { offered, chosen, label, methodPicked, pickMoneyMethod, pickTap, status, chargeByTap, waiting: computed(() => tap.step.value === 'waiting'), cancel: tap.cancel, error: tap.error }
}
