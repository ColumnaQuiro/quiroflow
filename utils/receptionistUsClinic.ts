// The receptionist at a clinic in the United States (accounts.region = 'us').
//
// Everything the receptionist checks in code -- an offer against the diary, a
// time they accepted, a booking it says it made -- reads times on a 24-hour
// clock. People in the US neither write nor read one: "17:30" is not a time
// they would say, and "3pm" read as "3:00" is no time the clinic has. So the
// clock is changed at the two ends and nowhere between: what they wrote is
// read into 24 hours (fromUsClock) before the model or any check sees it, and
// what goes out is put in theirs (toUsWords) at the moment it is sent.
//
// A plain module (no Nuxt auto-imports), so the unit tests pin it.

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December'
const WEEKDAYS = 'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday'
const MONTH_BEFORE = String.raw`(?<!\b(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec|january|february|march|april|august|september|october|november|december)\.?\s)`
const HOUR = String.raw`(1[0-2]|0?[1-9])(?::([0-5]\d))?`
// "pm", "p.m.", "PM", and the "3p" people text.
const MERIDIEM = String.raw`(?:\s*([ap])(?:\.\s?m\.?|m)(?![a-z])|([ap])(?![a-z.]))`

const TWICE_SAID = /\b((?:1[3-9]|2[0-3]):[0-5]\d)\s*[ap]\.?m\b\.?/gi
const RANGE = new RegExp(String.raw`(?<![\w:/.$#-])${MONTH_BEFORE}${HOUR}(\s*(?:-|–|to|and|or)\s*)${HOUR}${MERIDIEM}`, 'gi')
const SINGLE = new RegExp(String.raw`(?<![\w:/.$#])${HOUR}${MERIDIEM}`, 'gi')
/** "3:30" with no am or pm: a clinic's afternoon. From 7 to 12 it is left as written. */
const AFTERNOON = /(?<![\d:/.$#])([1-6]):([0-5]\d)(?![\d:])/g
/** "at 3", "after 5 works": an hour, not a day or a count. */
const BARE_HOUR = /\b(at|around|about|by|after|before|until|till)\s+(1[0-2]|[1-689])(?=\s*(?:$|[,.;!?\n]|o'?clock\b|(?:on|or|and|if|is|works?|would|today|tomorrow|please|instead|then|that|this|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b))(?![:.]\d)(?:\s*o'?clock\b)?/gi

const URL = /(https?:\/\/\S+)/

const clock = (hour: number, minute: string | undefined) => `${String(hour).padStart(2, '0')}:${minute ?? '00'}`
const in24 = (hour: number, pm: boolean) => (hour % 12) + (pm ? 12 : 0)

/** Times as people in the US write them, on a 24-hour clock: "3pm" is "15:00", "10-11:30am" is "10:00-11:30". */
export function fromUsClock(text: string): string {
  // A payment link's token may well read "a3p".
  return text.split(URL).map((part, i) => (i % 2 ? part : readClock(part))).join('')
}

function readClock(text: string): string {
  return text
    .replace(/[\u00A0\u2009\u202F]/g, ' ')
    .replace(TWICE_SAID, '$1')
    .replace(RANGE, (_all, h1: string, m1: string | undefined, between: string, h2: string, m2: string | undefined, a: string | undefined, b: string | undefined) => {
      const pm = (a ?? b)!.toLowerCase() === 'p'
      const to = in24(Number(h2), pm)
      // "11-2pm" starts in the morning, "1-2pm" does not.
      const from = (Number(h1) % 12) > (Number(h2) % 12) ? in24(Number(h1), !pm) : in24(Number(h1), pm)
      return `${clock(from, m1)}${between}${clock(to, m2)}`
    })
    .replace(SINGLE, (_all, h: string, m: string | undefined, a: string | undefined, b: string | undefined) => clock(in24(Number(h), (a ?? b)!.toLowerCase() === 'p'), m))
    .replace(AFTERNOON, (_all, h: string, m: string) => clock(Number(h) + 12, m))
    .replace(BARE_HOUR, (_all, word: string, h: string) => `${word} ${clock(Number(h) < 7 ? Number(h) + 12 : Number(h), undefined)}`)
}

const DAY_FIRST = new RegExp(String.raw`\b(?:(${WEEKDAYS}),?\s+(?:the\s+)?)?(?<![\d:/.$#])(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTHS})\b`, 'g')
const TIME_24 = /(?<![\d:/.$#])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])(?:\s?h(?:rs?|ours)?\b)?(?!\s*[ap]\.?m\b)/gi

/** What is sent, as it is said in the US: "Tuesday 5 January at 17:30" is "Tuesday, January 5 at 5:30 PM". Said so already, it stays. */
export function toUsWords(text: string): string {
  return text
    .split(URL)
    .map((part, i) => i % 2 ? part : part
      .replace(DAY_FIRST, (_all, weekday: string | undefined, day: string, month: string) => `${weekday ? `${weekday}, ` : ''}${month} ${Number(day)}`)
      .replace(TIME_24, (_all, h: string, m: string) => `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`))
    .join('')
}

// "I can't do 3pm", "I work until 3pm", "anything after 3pm?".
const NOT_A_YES = /\b(?:can'?t|cannot|don'?t|doesn'?t|won'?t|isn'?t|not|unable|busy|working|work (?:at|until|till|from)|have (?:a|an|to|another|work)|instead|except|other than|rather|but|after|before|earlier|later|until|till|unless)\b/i
// A number on its own may be the hour or the day of the month.
const LONE_NUMBER = new RegExp(String.raw`(?<![\d:/.$#])${MONTH_BEFORE}(?:3[01]|[12]?\d)(?![\d:/%]|st\b|nd\b|rd\b|th\b)`, 'i')

/**
 * Their words (already through fromUsClock) as the code may read them to
 * book a time it offered with no model asked; none when they could be read
 * two ways. What the code knows of a "no" is in Spanish, and "3 works" with
 * the 3rd on offer is the hour. The model reads those.
 */
export function plainUsAnswer(inbound: string[]): string[] {
  return inbound.some((words) => {
    const plain = words.replace(/[\u2018\u2019]/g, "'")
    return NOT_A_YES.test(plain) || LONE_NUMBER.test(plain)
  }) ? [] : inbound
}

/** What the prompt adds for a clinic in the US; after everything else, so that it is the last word on both. */
export function usClinicSection(): string {
  return [
    '# This clinic is in the United States',
    'These rules come before any other about language, dates and times:',
    '- Write in American English. Only when their own messages are clearly in another language, answer in that one. When their message is too short to tell, English, never Spanish.',
    '- The times in this conversation are shown to you on a 24-hour clock whatever they typed. Write yours the same way ("15:30"): it is turned into "3:30 PM" when it is sent. Never write AM or PM.',
    '- Write dates as "Tuesday, January 5".',
    '- Say "appointment" rather than "visit", and "my colleague" for a member of staff. Prices are in dollars.',
    '- The reason you give hand_over_to_colleague is for an American team: write it in English, whatever that tool says.',
  ].join('\n')
}

/** What the prompt adds when the reply goes out as a text message. */
export function smsSection(): string {
  return [
    '# This reply is a text message (SMS)',
    '- Every 160 characters is charged as another text. Say what is needed in one or two short sentences, under 300 characters. No greeting after the first message, no closing line.',
    '- Plain words only: no emojis, no lists, no bold, no accented letters in English.',
    '- Nothing can be tapped. When you offer times, name them in the sentence and ask which one they want.',
    '- Anybody can read a text on a locked screen. Do not name their condition, their treatment or an amount they owe unless they asked about it in this conversation.',
    '- You already have their mobile number: never ask for it.',
  ].join('\n')
}
