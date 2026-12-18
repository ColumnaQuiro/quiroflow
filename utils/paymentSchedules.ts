// Autopay on a bono or a membership is a payment_schedules row: how often it
// charges (interval + interval_count, Stripe's vocabulary) and where it
// stands. These say both in words for the Billing tab.

type Translate = (en: string, es: string) => string

/** The schedule's status in words. The pill used to show the raw "past_due" in either language. */
export function scheduleStatusLabel(status: string, t: Translate): string {
  const labels: Record<string, [string, string]> = {
    active: ['Active', 'Activo'],
    completed: ['Completed', 'Completado'],
    canceled: ['Stopped', 'Detenido'],
    past_due: ['Payment failed', 'Pago fallido'],
  }
  const l = labels[status]
  return l ? t(l[0], l[1]) : status
}

/** What follows "every": "month", "3 months", "día". An unknown interval reads as stored. */
export function scheduleIntervalLabel(interval: string, count: number, t: Translate): string {
  const labels: Record<string, [string, string, string, string]> = {
    day: ['day', 'days', 'día', 'días'],
    week: ['week', 'weeks', 'semana', 'semanas'],
    month: ['month', 'months', 'mes', 'meses'],
    year: ['year', 'years', 'año', 'años'],
  }
  const l = labels[interval]
  if (!l) return `${count} ${interval}`
  return count === 1 ? t(l[0], l[2]) : `${count} ${t(l[1], l[3])}`
}

/** The status pill's tone. */
export const SCHEDULE_TONE: Record<string, 'success' | 'neutral' | 'danger'> = {
  active: 'success',
  completed: 'neutral',
  canceled: 'neutral',
  past_due: 'danger',
}
