// The professional's side of a videoconsulta runs in a browser window of its
// own (pages/llamada/[id].vue), with nothing in it but the call. Inside the
// app it was cut off by anything that took its screen away: opening another
// section, or changing account, which loads the whole app again.
//
// The window and the visit's screen (pages/videoconsulta/[id].vue) talk over
// a BroadcastChannel named after the visit, because a reference to a window
// does not survive the screen that opened it.

export type VideoCallMessage =
  | 'ping' // the visit's screen asks whether the window is there
  | 'open' // the window: it is
  | 'closed' // the window: closing
  | 'end' // the visit's screen: the visit is finished, close
  | 'takeover' // a newer window for the same visit: the older one closes

export const VIDEO_CALL_WINDOW_FEATURES = 'popup,width=1100,height=760'

const PREFIX = '/llamada/'

export function videoCallPath(appointmentId: string): string {
  return `${PREFIX}${appointmentId}`
}

/** The window's name and its channel's: one of each per visit. */
export function videoCallName(appointmentId: string): string {
  return `quiroflow-llamada-${appointmentId}`
}

/** Whether this page is a call window, which must never reload by itself. */
export function isVideoCallPath(path: string): boolean {
  return path.startsWith(PREFIX)
}
