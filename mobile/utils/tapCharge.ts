// The order a Tap to Pay charge opened before its receipt goes in
// (composables/useTapToPay.ts). The card screen comes up at once, while the
// receipt is still being raised (Tap to Pay on iPhone App Requirements 5.6),
// and three things have to hold whatever happens to either:
//   - no card is confirmed until the server has tied the charge to a receipt
//     that owes exactly that amount (`attach`). Reading a card takes nothing;
//     confirming it does;
//   - a receipt that could not be raised, or that credit settled, takes the
//     card screen away instead of leaving it asking for a card;
//   - it does not end while the receipt is still being written, or a second
//     press would raise another.

/** The receipt to pay; 'settled' when credit covered it all; null when none could be raised. */
export type RaisedReceipt = string | 'settled' | null

export interface TapChargeSteps {
  /** Shows the card screen; resolves when a card has been read. */
  collect: () => Promise<unknown>
  /** Takes the card screen away. Does nothing when it is not up yet. */
  stopCollecting: () => Promise<unknown>
  /** A card has been read. Nothing is charged yet. */
  collected: () => void
  /** Ties the charge to the receipt; rejects when the amount is not what it owes. */
  attach: (receiptId: string) => Promise<unknown>
  /** Charges the card. */
  confirm: () => Promise<unknown>
}

/**
 * Has the phone read a charge opened early before it is pressed, once it is
 * connected, so that pressing only has to show the card screen. Never
 * rejects: what could not be done ahead is done when the card is asked for.
 */
export async function readAhead(
  opened: Promise<{ clientSecret: string } | null>,
  connected: Promise<unknown>,
  prepare: (clientSecret: string) => Promise<unknown>,
): Promise<void> {
  try {
    const intent = await opened
    if (!intent) return
    await connected
    await prepare(intent.clientSecret)
  } catch {}
}

const isReceipt = (r: RaisedReceipt): r is string => r !== null && r !== 'settled'

/** 'confirmed' when the card was charged; otherwise what the receipt came to, with nothing charged. */
export async function chargeWhileRaising(raising: Promise<RaisedReceipt>, steps: TapChargeSteps, retryMs = 300): Promise<'confirmed' | 'settled' | null> {
  const receipt = raising.catch((): RaisedReceipt => null)
  let collecting = true
  // Asked again until it goes: the screen can still be on its way up, and
  // there is nothing to take away until it is.
  const closing = receipt.then(async (r) => {
    if (isReceipt(r)) return
    while (collecting) {
      await steps.stopCollecting().catch(() => {})
      if (collecting) await new Promise((resolve) => setTimeout(resolve, retryMs))
    }
  })
  try {
    await steps.collect()
  } catch (err) {
    collecting = false
    const r = await receipt
    if (!isReceipt(r)) return r === 'settled' ? 'settled' : null
    throw err
  } finally {
    collecting = false
  }
  steps.collected()
  const r = await receipt
  await closing
  if (!isReceipt(r)) return r === 'settled' ? 'settled' : null
  await steps.attach(r)
  await steps.confirm()
  return 'confirmed'
}
