// A care plan's cadence: visits_per_period visits every frequency_value weeks
// or months (utils/carePlanCadence.ts, shared with the web, says why both).
import { carePlanCadenceLabel, carePlanGapDays, planVisitsPerPeriod, type PlanCadence } from '../../utils/carePlanCadence'
import { addDaysToDate, addMonthsToDate } from '../../utils/clinicClock'

export type CarePlanCadence = PlanCadence

/** "weekly", "2× a week", "every 2 weeks", "monthly" -- the cadence as people say it. */
export function cadenceLabel(plan: CarePlanCadence, t: (en: string, es: string) => string): string {
  return carePlanCadenceLabel(plan, t)
}



/** The date the plan says the visit after `from` (YYYY-MM-DD) is due. */
export function nextDueDate(plan: CarePlanCadence, from: string): string {
  // Several visits a period: the average gap between them (as Care Plan Alerts).
  if (planVisitsPerPeriod(plan) > 1) return addDaysToDate(from, carePlanGapDays(plan))
  return plan.frequency_unit === 'month' ? addMonthsToDate(from, plan.frequency_value) : addDaysToDate(from, plan.frequency_value * 7)
}
