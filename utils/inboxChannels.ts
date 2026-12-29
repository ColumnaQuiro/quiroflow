// What an Inbox channel can do, for the web's Inbox, the app's and a lead's
// thread. Relative imports only: the staff app auto-imports this directory.

/** Text alone: no files, and no templates to restart with. */
const TEXT_ONLY = new Set(['instagram', 'messenger', 'webchat', 'support', 'sms'])

/**
 * Channels with no 24-hour window: the app's thread and QuiroFlow's help are
 * ours, a website visitor reads the answer whenever they next open the chat,
 * and for a text it is their agreement that counts, and STOP
 * (server/api/sms/send.post.ts).
 */
const NO_WINDOW = new Set(['in_app', 'webchat', 'support', 'sms'])

export const inboxChannelTakesFiles = (channel: string) => !TEXT_ONLY.has(channel)
export const inboxChannelHasWindow = (channel: string) => !NO_WINDOW.has(channel)
