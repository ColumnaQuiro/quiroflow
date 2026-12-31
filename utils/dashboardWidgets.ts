export type WidgetSize = 'sm' | 'md' | 'lg'

export interface WidgetDef {
  type: string
  label: string
  /**
   * The title in Spanish. This file is plain data with no useT() to call, so
   * both languages live here and the screen picks with t(label, labelEs).
   * The English one alone was what a Spanish dashboard showed.
   */
  labelEs: string
  defaultSize: WidgetSize
  component: string
  /** Offered only to owners (the monthly goals: targets include income). */
  ownerOnly?: boolean
}

// Every widget there has been. Report-derived widgets are opt-in via the
// Panel's "choose what shows" tray and respect its period and practitioner.
export const WIDGET_REGISTRY: WidgetDef[] = [
  { type: 'weekly_visits', label: 'Visits this week', labelEs: 'Visitas esta semana', defaultSize: 'md', component: 'DashboardWeeklyVisitsWidget' },
  // Not "this month": it follows the dashboard's date range, which the header
  // shows beside it. The big figure is money collected, so the title says so.
  { type: 'income_mini', label: 'Income collected', labelEs: 'Ingresos cobrados', defaultSize: 'sm', component: 'DashboardIncomeMiniWidget' },
  { type: 'visit_summary', label: 'Visit summary', labelEs: 'Resumen de visitas', defaultSize: 'sm', component: 'DashboardVisitSummaryWidget' },
  { type: 'debtors_mini', label: 'Debtors', labelEs: 'Deudores', defaultSize: 'sm', component: 'DashboardDebtorsMiniWidget' },
  { type: 'next_up_today', label: 'Next up today', labelEs: 'Próximas citas de hoy', defaultSize: 'sm', component: 'DashboardNextUpTodayMiniWidget' },
  { type: 'active_patients', label: 'Active patients', labelEs: 'Pacientes activos', defaultSize: 'sm', component: 'DashboardActivePatientsWidget' },
  { type: 'no_show_rate', label: 'No-show rate', labelEs: 'Tasa de ausencias', defaultSize: 'sm', component: 'DashboardNoShowRateMiniWidget' },
  { type: 'recalls_due', label: 'Recalls due', labelEs: 'Recordatorios pendientes', defaultSize: 'sm', component: 'DashboardRecallsDueMiniWidget' },
  { type: 'continuity_alerts', label: 'Care plans behind schedule', labelEs: 'Planes de cuidados con retraso', defaultSize: 'sm', component: 'DashboardContinuityAlertsMiniWidget' },
  { type: 'visits_by_type', label: 'Visits by type', labelEs: 'Visitas por tipo', defaultSize: 'sm', component: 'DashboardVisitsByTypeWidget' },
  { type: 'total_patients', label: 'Total patients', labelEs: 'Total de pacientes', defaultSize: 'sm', component: 'DashboardTotalPatientsWidget' },
  { type: 'appointment_distribution_mini', label: 'Appointment distribution', labelEs: 'Distribución de citas', defaultSize: 'sm', component: 'DashboardAppointmentDistributionMiniWidget' },
  // Note: despite their type/component names, DashboardStatisticsMiniWidget's
  // body is actually visits/PVA/retention, and DashboardUpcomingVisitsMiniWidget's
  // body is actually the monthly appointment-volume trend -- a pre-existing
  // mismatch between these two files' names and their content. Labels below
  // describe what each component really renders rather than its file name;
  // left the `type`/`component` values alone since those are persisted in
  // team_members.dashboard_layout and renaming them would need a migration.
  { type: 'statistics_mini', label: 'Visit value & retention', labelEs: 'Valor por visita y retención', defaultSize: 'sm', component: 'DashboardStatisticsMiniWidget' },
  { type: 'memberships_mini', label: 'Memberships', labelEs: 'Membresías', defaultSize: 'sm', component: 'DashboardMembershipsMiniWidget' },
  { type: 'upcoming_visits_mini', label: 'Appointment volume trend', labelEs: 'Evolución del volumen de citas', defaultSize: 'sm', component: 'DashboardUpcomingVisitsMiniWidget' },
  { type: 'monthly_goals', label: 'Monthly goals', labelEs: 'Objetivos mensuales', defaultSize: 'md', component: 'DashboardMonthlyGoalsWidget', ownerOnly: true },
]

// What the Panel itself now shows, always, in its fixed metrics block: the
// row of figures, the visits chart, "Para mirar" and "Por profesional"
// (pages/dashboard.vue, Dec 2026). These widgets were the old default layout;
// they stay registered because saved layouts name them and the app's Números
// screen draws several of them, but the Panel neither offers nor shows them,
// or it would say the same thing twice.
export const PANEL_COVERED_TYPES = new Set([
  'weekly_visits',
  'income_mini',
  'visit_summary',
  'debtors_mini',
  'next_up_today',
  'active_patients',
  'no_show_rate',
  'recalls_due',
  'continuity_alerts',
])

// The widgets someone can still choose to add below the Panel's figures.
export const OPTIONAL_WIDGETS = WIDGET_REGISTRY.filter((w) => !PANEL_COVERED_TYPES.has(w.type))

// The default layout of chosen widgets: none. The Panel's own block is the
// default now.
export const CORE_WIDGET_TYPES: string[] = []

export function widgetDef(type: string): WidgetDef | undefined {
  return WIDGET_REGISTRY.find((w) => w.type === type)
}

// 12-column grid: sm = a third, md = two-thirds, lg = full width.
// Every size stacks full-width below md -- a "third-width" widget on a
// 12-col grid is unusably narrow on a phone regardless of what it's set to.
export const SIZE_COL_SPAN: Record<WidgetSize, string> = {
  sm: 'col-span-12 md:col-span-4',
  md: 'col-span-12 md:col-span-8',
  lg: 'col-span-12',
}

export const NEXT_SIZE: Record<WidgetSize, WidgetSize> = { sm: 'md', md: 'lg', lg: 'sm' }
