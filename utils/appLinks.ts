import { deskSms } from './smsText'

// Where the QuiroFlow patient app lives in the two stores.
//
// One module, because the same two links now appear on the booking
// confirmation, on the patient portal and in Settings > Patient app. Three
// copies of a URL is three places to forget when one of them changes.

/** Bundle ID on iOS, package name on Android -- the same string for both. */
export const APP_BUNDLE_ID = 'com.quiroflow.app'

/**
 * The App Store's own numeric ID for the app -- a ten-digit number, NOT the
 * bundle ID above. Apple has no public URL shape keyed on a bundle ID, so
 * this number is the only way to link straight to the listing.
 *
 * Find it in App Store Connect > Apps > QuiroFlow > General > App
 * Information, where it is labelled "Apple ID", or by copying the app's
 * "View on App Store" link and taking the digits after `id`.
 *
 * While it is empty, `appStoreUrl()` returns null and every caller hides its
 * iOS button rather than shipping a link that 404s at a patient.
 *
 * Filled in 2026-09-14, once the app was actually live: Apple's public
 * lookup (`itunes.apple.com/lookup?bundleId=com.quiroflow.app&country=es`)
 * reports it released on 2026-09-10 at version 1.1. Until then the iOS
 * button was hidden everywhere, which is why only Android had one.
 */
export const APP_STORE_NUMERIC_ID = '6805009978'

/**
 * Spanish storefront, deliberately -- the app is sold only in Spain, France and
 * Italy (see CLAUDE.md "Releasing the mobile app"). A bare apps.apple.com/app/id…
 * link resolves against the visitor's own storefront, which anywhere else is a
 * "not available" page rather than the app.
 */
export function appStoreUrl(): string | null {
  return APP_STORE_NUMERIC_ID ? `https://apps.apple.com/es/app/quiroflow/id${APP_STORE_NUMERIC_ID}` : null
}

/** Play resolves the listing from the package name, so this needs no second identifier. */
export function playStoreUrl(): string {
  return `https://play.google.com/store/apps/details?id=${APP_BUNDLE_ID}`
}

/**
 * {{app_links}}: both stores on one line, for a WhatsApp variable (which
 * cannot hold a line break) as much as for an email.
 */
export function appLinksText(): string {
  const ios = appStoreUrl()
  return [ios ? `App Store: ${ios}` : null, `Google Play: ${playStoreUrl()}`].filter(Boolean).join(' · ')
}

/**
 * The WhatsApp template a patient's profile sends from "Enviar la app por
 * WhatsApp": the store links, and how to join with the clinic code. Created by
 * each clinic in its own WhatsApp Manager (Columnaquiro's has es, en and fr),
 * because a template belongs to the WhatsApp account, and its text carries
 * that clinic's code. {{1}} is the patient's first name.
 */
export const APP_DOWNLOAD_TEMPLATE = 'descarga_app'

/** The same, by email and by text, for a clinic that sends those. */
export function appInviteWords(clinicName: string, language: string | null | undefined): { subject: string; text: string; sms: string } {
  const sms = deskSms(clinicName, `see and change your appointments in our app. ${appLinksText()}`)
  if ((language ?? '').toLowerCase().startsWith('en')) {
    return { subject: `The app of ${clinicName}`, text: `You can see your appointments, change them and message us from our app. Download it here:\n\n${appLinksText().replace(' · ', '\n')}`, sms }
  }
  return { subject: `La app de ${clinicName}`, text: `En nuestra app puedes ver tus citas, cambiarlas y escribirnos. Descárgala aquí:\n\n${appLinksText().replace(' · ', '\n')}`, sms }
}
