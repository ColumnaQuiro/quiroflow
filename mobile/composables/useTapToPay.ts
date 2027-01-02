import { Capacitor, registerPlugin } from '@capacitor/core'
import type { NuxtApp } from '#app'
import { chargeWhileRaising, readAhead, type RaisedReceipt } from '~/utils/tapCharge'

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
//   3. the server opens the charge (/api/terminal/payment-intent). In the
//      checkout that happens as soon as Tap to Pay is picked, for what is on
//      screen (openEarly), so that pressing the button only has to show the
//      card screen; the receipt is raised meanwhile;
//   4. the card is collected on the phone, the server ties the charge to the
//      receipt -- only if that is exactly what it owes, so the amount is
//      never the app's (/api/terminal/attach) -- and the phone confirms it
//      (utils/tapCharge.ts). Without a charge opened early, the receipt
//      comes first and the charge is opened for what it owes;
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
// runtimeConfig.public.tapToPayIphone says the build has it.
//
// On iPhone, Apple's Tap to Pay on iPhone App Requirements (v1.8) decide the
// rest, and their numbers are cited where each is met:
//   - Apple's terms are accepted once per Stripe account, by someone allowed
//     to change the payment settings (3.8), from "Enable" here, in Profile
//     (pages/tap-to-pay.vue) or on the checkout's option, never greyed out
//     (5.3); the SDK shows them on the first connection, so nobody else's
//     phone connects before they are, and they are told to ask (3.8.1);
//   - why the location is needed is said before iOS asks (1.x), once per phone;
//   - Apple's own "how to take a payment" follows (4.x), and stays in Profile;
//   - the phone connects ahead of time, at launch and on coming back (1.5),
//     so Apple's card screen opens at once at checkout (5.6);
//   - an iPhone on iOS older than 17.6 is told to update (1.4);
//   - a card not approved says so, and the patient can have a receipt of it
//     (5.8-5.10); with the app closed, a push says so instead (5.12,
//     server/utils/staffPush.ts).
// The screens that say all this are components/TapToPayOverlay.vue.

export interface TerminalLocation {
  clinicId: string
  locationId: string
  livemode: boolean
  /** Apple's Tap to Pay on iPhone terms, accepted for the clinic's Stripe account. */
  appleTermsAccepted: boolean
}
export interface TerminalSetup {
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

/** The iOS version, from the web view's user agent ("iPhone OS 17_5_1"); null off iPhone. */
export function tapToPayIosVersion(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): [number, number] | null {
  const m = /(?:iPhone|CPU) OS (\d+)_(\d+)/.exec(userAgent)
  return m ? [Number(m[1]), Number(m[2])] : null
}
/** Apple's minimum for Tap to Pay on iPhone is iOS 17.6 (App Requirements 1.4). */
export function tapToPayIosTooOld(userAgent?: string): boolean {
  if (!onIphone()) return false
  const v = tapToPayIosVersion(userAgent)
  return !!v && (v[0] < 17 || (v[0] === 17 && v[1] < 6))
}

// Said once per phone: why Tap to Pay needs the location, before iOS asks
// (TapToPayOverlay's 'location'). Until then nothing connects in the
// background, since connecting is what makes iOS ask.
const LOCATION_EXPLAINED_KEY = 'tapToPayLocationExplained'
export const locationExplained = () => {
  try {
    return localStorage.getItem(LOCATION_EXPLAINED_KEY) === '1'
  } catch {
    return false
  }
}
export const rememberLocationExplained = () => {
  try {
    localStorage.setItem(LOCATION_EXPLAINED_KEY, '1')
  } catch {}
}

// Once per app run: the SDK is a singleton and is initialised in one mode.
let initializing: Promise<void> | null = null
let initializedTest: boolean | null = null
// The Nuxt app the token event answers through: the event arrives outside any
// component, where useStaffFetch cannot find the Supabase client by itself.
let tokenNuxtApp: NuxtApp | null = null
// The first connection on a phone sets Tap to Pay up, which can take a
// minute; the SDK reports it as a software update. 0..1 while it runs.
const configuring = ref<number | null>(null)

const TapToPayEducation = registerPlugin<{ available(): Promise<{ available: boolean }>; show(): Promise<void> }>('TapToPayEducation')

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
    await StripeTerminal.addListener(TerminalEventsEnum.StartInstallingUpdate, () => (configuring.value = 0))
    await StripeTerminal.addListener(TerminalEventsEnum.ReaderSoftwareUpdateProgress, ({ progress }) => (configuring.value = progress))
    await StripeTerminal.addListener(TerminalEventsEnum.FinishInstallingUpdate, () => (configuring.value = null))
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

let connecting: Promise<void> | null = null
/**
 * The phone connected as the reader under this location, reusing a
 * connection already there. On an iPhone whose clinic has not accepted
 * Apple's terms this is what shows them.
 */
async function connectPhone(location: TerminalLocation, merchantDisplayName: string | undefined) {
  // One at a time: the warm-up, picking the option and the charge can all ask
  // for it at once, and the SDK refuses a second search while one is running.
  while (connecting) await connecting.catch(() => {})
  connecting = connectPhoneNow(location, merchantDisplayName)
  try {
    await connecting
  } finally {
    connecting = null
  }
}
async function connectPhoneNow(location: TerminalLocation, merchantDisplayName: string | undefined) {
  await ensureInitialized(!location.livemode)
  const { StripeTerminal, TerminalConnectTypes } = await terminalPlugin()
  const { reader } = await StripeTerminal.getConnectedReader()
  if (reader && reader.locationId === location.locationId) return
  if (reader) await StripeTerminal.disconnectReader().catch(() => {})
  const { readers } = await StripeTerminal.discoverReaders({ type: TerminalConnectTypes.TapToPay, locationId: location.locationId })
  const phone = readers[0]
  if (!phone) throw new Error('UNSUPPORTED')
  try {
    await StripeTerminal.connectReader({ reader: phone, autoReconnectOnUnexpectedDisconnect: true, merchantDisplayName })
  } finally {
    configuring.value = null
  }
}

/** Whether this phone may take Tap to Pay for the clinic at all, before anything is asked of it. */
export function tapToPayReady(location: TerminalLocation | null) {
  return !!location && (!onIphone() || (location.appleTermsAccepted && !tapToPayIosTooOld())) && locationExplained()
}

let warming = false
/**
 * Connects the phone ahead of time, so Apple's card screen opens at once at
 * checkout (App Requirements 1.5, 5.6): called by the staff layout when the
 * app opens and each time it comes back. Silent, and only where a charge
 * could follow without asking anything of the person -- terms accepted, the
 * location explained on this phone. Returns the setup it read, for the
 * awareness screen.
 */
export async function warmUpTapToPay(nuxtApp: NuxtApp, clinicId: string | null): Promise<TerminalSetup | null> {
  const iphone = nuxtApp.$config.public.tapToPayIphone === true
  if (!tapToPayPlatform(iphone) || warming) return null
  warming = true
  tokenNuxtApp = nuxtApp
  try {
    const setup = await nuxtApp.runWithContext(() => useStaffFetch<TerminalSetup>('/api/terminal/setup'))
    const all = setup.locations
    const location = all.find((l) => l.clinicId === clinicId) ?? (all.length === 1 ? all[0]! : null)
    if (location && tapToPayReady(location)) await connectPhone(location, setup.merchantDisplayName).catch(() => {})
    return setup
  } catch {
    return null
  } finally {
    warming = false
  }
}

/** A charge opened on Stripe before its receipt exists (openEarly). */
interface EarlyCharge {
  amountCents: number
  locationId: string
  /** Null when it could not be opened: the charge then waits for the receipt, as ever. */
  intent: Promise<{ id: string; clientSecret: string } | null>
  /** Settled once the phone has read it (or could not): what charge() waits for. */
  ready: Promise<void>
}

/** Stripe's minimum charge (server/utils/terminalRules.ts). */
const TAP_TO_PAY_MIN_CENTS = 50

export type TapToPayStep = 'idle' | 'enabling' | 'connecting' | 'waiting' | 'processing' | 'done'

export function useTapToPay() {
  const t = useT()
  const nuxtApp = useNuxtApp()
  tokenNuxtApp = nuxtApp
  const iphone = useRuntimeConfig().public.tapToPayIphone === true

  const { can } = usePractitionerContext()
  const overlay = useTapToPayOverlay()

  const setup = ref<TerminalSetup | null>(null)
  const step = ref<TapToPayStep>('idle')
  const error = ref('')
  let openIntentId: string | null = null
  /** A card presented and not approved: the patient may have a receipt of it (5.10). */
  const notApprovedIntentId = ref<string | null>(null)
  /** Apple lets only someone who may change the payment settings accept its terms (3.8). */
  const canAcceptTerms = computed(() => can('settings_access') && can('billing_config'))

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

  const cancelIntent = (id: string) =>
    nuxtApp.runWithContext(() => useStaffFetch('/api/terminal/cancel', { method: 'POST', body: { paymentIntentId: id } })).catch(() => {})

  let early: EarlyCharge | null = null
  // The amount changed on another screen while the card was being read: from
  // then on this checkout charges the receipt it has raised, not its own sum.
  let earlyRefused = false
  /**
   * Gets everything the card screen waits for out of the way before the
   * charge is pressed: the phone connected, and the charge opened on Stripe
   * for this amount and read by the phone (preparePaymentIntent, which
   * patches/ adds to the plugin: reading it on the press cost 0.3 s).
   * Nothing is charged by it, and it says nothing when it
   * fails: the charge then takes the longer way.
   */
  function openEarly(amountCents: number, location: TerminalLocation) {
    if (earlyRefused || (early && early.amountCents === amountCents && early.locationId === location.locationId)) return
    dropEarly()
    const connected = connectPhone(location, setup.value?.merchantDisplayName)
    connected.catch(() => {})
    const intent = nuxtApp
      .runWithContext(() => useStaffFetch<{ id: string; clientSecret: string }>('/api/terminal/payment-intent', { method: 'POST', body: { amountCents } }))
      .catch(() => null)
    const ready = readAhead(intent, connected, async (clientSecret) => {
      const { StripeTerminal } = await terminalPlugin()
      await StripeTerminal.preparePaymentIntent({ paymentIntent: clientSecret })
    })
    early = { amountCents, locationId: location.locationId, intent, ready }
  }
  /** Not wanted after all (another way to pay, another amount, the sheet closed): nothing is left open on Stripe. */
  function dropEarly() {
    const unused = early
    early = null
    void unused?.intent.then((intent) => intent && cancelIntent(intent.id))
  }
  /** The charge opened early for exactly this, for charge() to use; null when there is none. */
  async function takeEarly(amountCents: number, location: TerminalLocation) {
    if (!early || early.amountCents !== amountCents || early.locationId !== location.locationId) return null
    const { intent, ready } = early
    early = null
    // Pressed before the phone finished reading it: that is waited for, not
    // started again.
    await ready
    return await intent
  }

  // The SDK's words are for developers; the ones a practitioner can act on
  // are said here, the rest shown as they come.
  function explain(err: unknown): string {
    const raw = String((err as { message?: string })?.message ?? err ?? '')
    if ((err as { statusCode?: number })?.statusCode === 409) {
      return t('The amount to charge has changed, so nothing was charged. Check it and try again.', 'El importe a cobrar ha cambiado, así que no se ha cobrado nada. Revísalo y vuelve a intentarlo.')
    }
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
    if (/declin/i.test(raw)) {
      return t('Card declined. Nothing was charged. Ask for another card or another way to pay.', 'Tarjeta rechazada. No se ha cobrado nada. Pide otra tarjeta u otra forma de pago.')
    }
    if (/timed? ?out|timeout/i.test(raw)) return t('Timed out: no card was held to the phone. Try again.', 'Tiempo agotado: no se ha acercado ninguna tarjeta. Vuelve a intentarlo.')
    if (/accountLinking|accountNotLinked|terms/i.test(raw)) {
      return t("Apple's Tap to Pay terms were not accepted, so this iPhone cannot take cards yet.", 'No se han aceptado las condiciones de Tap to Pay de Apple, así que este iPhone aún no puede cobrar.')
    }
    if (/cancel/i.test(raw)) return ''
    return raw || t('The payment could not be taken.', 'No se pudo cobrar.')
  }

  async function cancelOpenIntent() {
    const id = openIntentId
    openIntentId = null
    if (id) await cancelIntent(id)
  }

  // Read back from Stripe and recorded. A card still settling is retried
  // briefly; past that the webhook records it when Stripe says so.
  async function recordCharge(paymentIntentId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const result = await useStaffFetch<{ recorded: boolean; status: string }>('/api/terminal/record', { method: 'POST', body: { paymentIntentId } })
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
  }

  /**
   * Takes what is owed by Tap to Pay, on the receipt `raising` ends in. With
   * a charge opened early for `amountCents` the card screen comes up at once;
   * without one, the receipt comes first and the charge is opened for it.
   * 'charged' when it was recorded; 'settled' when credit covered the receipt
   * and no card was needed; null when no receipt could be raised; false with
   * `error` set (empty when the practitioner cancelled).
   */
  async function charge(raising: Promise<RaisedReceipt>, amountCents: number, location: TerminalLocation): Promise<'charged' | 'settled' | null | false> {
    if (step.value !== 'idle' && step.value !== 'done') return false
    error.value = ''
    notApprovedIntentId.value = null
    step.value = 'connecting'
    let presented: string | null = null
    // Whatever stops it, the receipt is let finish before anyone can press again.
    const settled = raising.catch((): RaisedReceipt => null)
    try {
      const opened = await takeEarly(amountCents, location)
      openIntentId = opened?.id ?? null
      let receipt: RaisedReceipt = null
      if (!opened) {
        receipt = await settled
        if (receipt === null || receipt === 'settled') {
          step.value = 'idle'
          return receipt
        }
      }
      await connectPhone(location, setup.value?.merchantDisplayName)
      const { StripeTerminal } = await terminalPlugin()

      const intent = opened ?? (await useStaffFetch<{ id: string; clientSecret: string }>('/api/terminal/payment-intent', { method: 'POST', body: { invoiceId: receipt } }))
      openIntentId = intent.id
      step.value = 'waiting'
      const outcome = await chargeWhileRaising(settled, {
        collect: () => StripeTerminal.collectPaymentMethod({ paymentIntent: intent.clientSecret }),
        stopCollecting: () => StripeTerminal.cancelCollectPaymentMethod(),
        collected: () => (step.value = 'processing'),
        attach: async (invoiceId) => {
          if (opened) await useStaffFetch('/api/terminal/attach', { method: 'POST', body: { paymentIntentId: intent.id, invoiceId } })
          presented = intent.id
        },
        confirm: () => StripeTerminal.confirmPaymentIntent(),
      })
      if (outcome !== 'confirmed') {
        await cancelOpenIntent()
        step.value = 'idle'
        return outcome
      }
      openIntentId = null
      return (await recordCharge(intent.id)) ? 'charged' : false
    } catch (err) {
      await cancelOpenIntent()
      if ((err as { statusCode?: number })?.statusCode === 409) earlyRefused = true
      await settled
      error.value = explain(err)
      // A card was held to the phone and not approved: a receipt can say so.
      if (presented && error.value) notApprovedIntentId.value = presented
      step.value = 'idle'
      return false
    }
  }

  /**
   * Gets this phone ready for Tap to Pay, asking what it has to first: why
   * the location is needed (once per phone), then, on an iPhone whose clinic
   * has not accepted them, Apple's terms -- shown by the SDK on connecting,
   * with the setup's progress -- and then Apple's "how to take a payment".
   * False with `error` set when it cannot (someone else has to accept the
   * terms, iOS too old, the person said no).
   */
  async function enable(location: TerminalLocation): Promise<boolean> {
    error.value = ''
    if (tapToPayIosTooOld()) {
      error.value = t('Tap to Pay on iPhone needs iOS 17.6 or later. Update this iPhone in Settings › General › Software Update.', 'Tap to Pay en iPhone necesita iOS 17.6 o posterior. Actualiza este iPhone en Ajustes › General › Actualización de software.')
      return false
    }
    const newTerms = onIphone() && !location.appleTermsAccepted
    if (newTerms && !canAcceptTerms.value) {
      error.value = t(
        'Tap to Pay on iPhone is not enabled for this clinic yet. Ask an owner, or whoever manages the payment settings, to enable it from their iPhone.',
        'Tap to Pay en iPhone aún no está activado en esta clínica. Pide a un propietario, o a quien gestione los ajustes de pagos, que lo active desde su iPhone.',
      )
      return false
    }
    if (!locationExplained()) {
      if (!(await overlay.ask('location'))) return false
      rememberLocationExplained()
    }
    if (!newTerms) return true
    step.value = 'enabling'
    try {
      await connectPhone(location, setup.value?.merchantDisplayName)
      await useStaffFetch('/api/terminal/apple-terms', { method: 'POST' })
      for (const l of setup.value?.locations ?? []) l.appleTermsAccepted = true
      location.appleTermsAccepted = true
    } catch (err) {
      error.value = explain(err)
      return false
    } finally {
      step.value = 'idle'
    }
    await showTapToPayEducation()
    return true
  }

  async function sendNotApprovedReceipt(): Promise<boolean> {
    const id = notApprovedIntentId.value
    if (!id) return false
    try {
      await useStaffFetch('/api/terminal/declined-receipt', { method: 'POST', body: { paymentIntentId: id } })
      notApprovedIntentId.value = null
      return true
    } catch (err) {
      error.value = String((err as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Could not send the receipt.', 'No se ha podido enviar el recibo.'))
      return false
    }
  }

  /** The practitioner pressed Cancel while the phone waited for a card. */
  async function cancel() {
    if (step.value !== 'waiting') return
    const { StripeTerminal } = await terminalPlugin()
    await StripeTerminal.cancelCollectPaymentMethod().catch(() => {})
  }

  return { setup, load, locationFor, openEarly, dropEarly, charge, cancel, enable, step, error, configuring, canAcceptTerms, notApprovedIntentId, sendNotApprovedReceipt }
}

/**
 * Apple's own "how to take a payment" for Tap to Pay on iPhone (4.x), shown
 * by iOS 18 and later through ProximityReaderDiscovery
 * (ios/App/App/TapToPayEducationPlugin.swift); the app's own words on
 * Android and on older iOS.
 */
export async function showTapToPayEducation() {
  if (onIphone()) {
    try {
      if ((await TapToPayEducation.available()).available) {
        await TapToPayEducation.show()
        return
      }
    } catch {}
  }
  await useTapToPayOverlay().ask('education')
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
  /** Why picking it did not work: Apple's terms not accepted by this person, iOS too old… */
  const hint = ref('')
  // Never greyed out (App Requirements 5.3): on a phone not yet set up,
  // picking it sets it up -- Apple's terms for whoever may accept them, the
  // location explained -- and says why not to anyone else.
  async function pickTap() {
    hint.value = ''
    tap.notApprovedIntentId.value = null
    const loc = location.value
    if (!loc) return
    if (!tapToPayReady(loc) && !(await tap.enable(loc))) {
      hint.value = tap.error.value
      return
    }
    // Recorded as a card payment: the method under it is 'card'.
    co.pickMethod(co.paymentMethods.value.find((m) => m.key === 'card')?.key ?? co.checkoutMethod.value)
    picked.value = true
  }
  const settingUp = computed(() => {
    const p = tap.configuring.value
    return p == null ? t('Setting up Tap to Pay…', 'Configurando Tap to Pay…') : t(`Setting up Tap to Pay… ${Math.round(p * 100)}%`, `Configurando Tap to Pay… ${Math.round(p * 100)} %`)
  })
  const status = computed(() => {
    if (tap.step.value === 'enabling') return settingUp.value
    if (tap.step.value === 'connecting') return tap.configuring.value == null ? t('Preparing Tap to Pay…', 'Preparando Tap to Pay…') : settingUp.value
    if (tap.step.value === 'waiting') return t('Hold the card, phone or watch against the back of this phone.', 'Acerca la tarjeta, el móvil o el reloj a la parte de atrás de este teléfono.')
    if (tap.step.value === 'processing') return t('Processing the payment…', 'Procesando el pago…')
    if (tap.step.value === 'done') return t('Payment approved', 'Pago aprobado')
    return ''
  })
  // Opened on Stripe as soon as it is picked, and again when the amount
  // changes, so the card screen is up the moment the button is pressed
  // (App Requirements 5.6). Nothing while a charge is under way.
  const charging = ref(false)
  const earlyCents = computed(() => (chosen.value && !charging.value && tapToPayReady(location.value) ? co.restCents.value : 0))
  let openingEarly: ReturnType<typeof setTimeout> | undefined
  watch([earlyCents, location], ([cents, loc], [before]) => {
    clearTimeout(openingEarly)
    if (!loc || cents < TAP_TO_PAY_MIN_CENTS) return tap.dropEarly()
    // Just picked: now. An amount being changed: once it settles.
    openingEarly = setTimeout(() => tap.openEarly(cents, loc), before ? 500 : 0)
  })
  onScopeDispose(() => {
    clearTimeout(openingEarly)
    tap.dropEarly()
  })

  // Everything up to the card as the money path does it, while the card is
  // read on the phone, then the visit completed as a payment at the desk
  // would be.
  async function chargeByTap(): Promise<boolean> {
    charging.value = true
    try {
      const amountCents = co.restCents.value
      const raising = co.prepareCardCharge().then((target) => {
        // The receipt is raised: whatever happens to the card, the caller reloads.
        if (target !== null) opts.onWritten()
        return target
      })
      // Called before anything is awaited: `charging` drops a charge opened
      // early and not taken yet.
      const outcome = await tap.charge(raising, amountCents, location.value!)
      if (outcome === null) tap.error.value = co.error.value || t('Could not charge the visit.', 'No se ha podido cobrar la visita.')
      if (!outcome) return false
      await co.finishCardTaken()
      return !co.error.value
    } finally {
      charging.value = false
    }
  }
  // Apple's name for it on iPhone is a condition of the entitlement, in its
  // own wording per language (Tap to Pay on iPhone App Requirements, v1.8).
  const label = computed(() => (onIphone() ? t('Tap to Pay on iPhone', 'Tap to Pay en iPhone') : t('Tap to Pay on this phone', 'Tap to Pay en este teléfono')))
  const sendingReceipt = ref(false)
  async function sendNotApprovedReceipt() {
    sendingReceipt.value = true
    hint.value = (await tap.sendNotApprovedReceipt()) ? t('Receipt sent to the patient.', 'Recibo enviado al paciente.') : tap.error.value
    sendingReceipt.value = false
  }
  return {
    offered,
    chosen,
    label,
    methodPicked,
    pickMoneyMethod,
    pickTap,
    status,
    hint,
    chargeByTap,
    waiting: computed(() => tap.step.value === 'waiting'),
    /** The phone is not ready for a card yet: the footer draws its bar. */
    preparing: computed(() => tap.step.value === 'enabling' || tap.step.value === 'connecting'),
    configuring: tap.configuring,
    cancel: tap.cancel,
    error: tap.error,
    notApproved: computed(() => !!tap.notApprovedIntentId.value),
    sendingReceipt,
    sendNotApprovedReceipt,
  }
}

export type TapToPayScreen = 'awareness' | 'location' | 'education'
// One full-screen Tap to Pay screen at a time, over whatever is open
// (components/TapToPayOverlay.vue, in the staff layout): the checkout sheet,
// Profile and the launch all ask through here and wait for the answer.
const overlayScreen = ref<TapToPayScreen | null>(null)
let overlayAnswer: ((yes: boolean) => void) | null = null

export function useTapToPayOverlay() {
  function ask(screen: TapToPayScreen): Promise<boolean> {
    overlayAnswer?.(false)
    overlayScreen.value = screen
    return new Promise((resolve) => (overlayAnswer = resolve))
  }
  function answer(yes: boolean) {
    overlayScreen.value = null
    const done = overlayAnswer
    overlayAnswer = null
    done?.(yes)
  }
  return { screen: overlayScreen, ask, answer }
}

// The awareness screen (App Requirements 3.1-3.4) is shown once per phone,
// to anyone who could take Tap to Pay on it and whose clinic has not enabled it.
const AWARENESS_KEY = 'tapToPayAwarenessShown'
/** After the launch's warm-up: tells this person once that their iPhone can take cards. */
export async function offerTapToPayAwareness(setup: TerminalSetup | null, clinicId: string | null) {
  if (!setup || !onIphone()) return
  const location = setup.locations.find((l) => l.clinicId === clinicId) ?? (setup.locations.length === 1 ? setup.locations[0]! : null)
  if (!location || location.appleTermsAccepted) return
  try {
    if (localStorage.getItem(AWARENESS_KEY) === '1') return
    localStorage.setItem(AWARENESS_KEY, '1')
  } catch {
    return
  }
  if (await useTapToPayOverlay().ask('awareness')) await navigateTo('/tap-to-pay')
}
