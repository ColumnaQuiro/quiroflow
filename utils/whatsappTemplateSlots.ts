// Which of a message's own blanks each {{n}} of its WhatsApp template is.
//
// Everything QuiroFlow sends by itself fills a template by position: a
// reminder's are the name, the date, the time, the type and the practitioner.
// A clinic can take any of them out, and Meta wants the ones left numbered
// 1..n with none missing -- so without the visit type, the practitioner goes
// from {{5}} to {{4}}. TemplateSendValues.slots remembers it ([1, 2, 3, 5]);
// every sender puts its values in that order through here.
//
// A plain module with no imports: the senders, the Settings page and the app
// read it.

/**
 * The original blank of each {{n}}, for a body with `count` of them. Slots
 * that do not match the body are ignored: the template was changed at Meta
 * after they were kept, and its numbers are all there is to go by.
 */
export function slotOrder(count: number, slots: readonly number[] | null | undefined): number[] {
  return slots?.length === count ? [...slots] : Array.from({ length: count }, (_, i) => i + 1)
}

/** `values`, one per original blank, as a body with `count` blanks takes them. */
export function valuesInSlots<T>(values: readonly T[], count: number, slots: readonly number[] | null | undefined): (T | undefined)[] {
  return slotOrder(count, slots).map((slot) => values[slot - 1])
}
