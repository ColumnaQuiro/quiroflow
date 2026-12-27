// The screens of the calendar inside WhatsApp, as Meta's Flow JSON: what is
// drawn, and which screen may follow which. What each one says and offers is
// sent by /api/whatsapp/flow/<account> (whatsappCalendarScreens.ts).
//
// A published flow cannot be changed, only replaced: raise FLOW_VERSION with
// any change here, and keep the endpoint answering the versions already
// published. Meta's limits these are held to by tests/unit: 20 radio options,
// 200 in a dropdown, a dropdown's label fixed and at most 20 characters, no
// empty text anywhere.

export const FLOW_VERSION = 2

/** Meta takes 20 options in a list of buttons; more go in a dropdown. */
export const MAX_RADIO_OPTIONS = 20
export const MAX_DROPDOWN_OPTIONS = 200

export type CalendarScreen = 'TYPE' | 'DAY_AFTER_TYPE' | 'DAY' | 'HOUR' | 'REVIEW' | 'NOTICE' | 'NOTICE_AFTER'

// Only forwards, every screen joined to the rest, and no way in to one the
// calendar can open on: Meta takes a first screen only if no other leads to
// it, which is why the day and the notice are drawn twice. The phone refuses a
// screen that is not listed here after the one it is on, so any that can end
// in a notice (it lapsed, the visit has gone) says so. At most 10 in all.
export const FLOW_ROUTES: Record<CalendarScreen, CalendarScreen[]> = {
  TYPE: ['DAY_AFTER_TYPE', 'NOTICE_AFTER'],
  DAY_AFTER_TYPE: ['HOUR', 'NOTICE_AFTER'],
  DAY: ['HOUR', 'NOTICE_AFTER'],
  HOUR: ['REVIEW', 'NOTICE_AFTER'],
  REVIEW: ['NOTICE_AFTER'],
  // Never taken, since its button closes the calendar: what joins it to the rest.
  NOTICE: ['NOTICE_AFTER'],
  NOTICE_AFTER: [],
}

const text = (example: string) => ({ type: 'string', __example__: example })
const flag = (example: boolean) => ({ type: 'boolean', __example__: example })
const options = (example: { id: string; title: string }[]) => ({
  type: 'array',
  items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } },
  __example__: example,
})

const heading = (key: string) => ({ type: 'TextHeading', text: `\${data.${key}}` })
const body = (key: string, visible?: string) => ({ type: 'TextBody', text: `\${data.${key}}`, ...(visible ? { visible: `\${data.${visible}}` } : {}) })
const caption = (key: string, visible?: string) => ({ type: 'TextCaption', text: `\${data.${key}}`, ...(visible ? { visible: `\${data.${visible}}` } : {}) })
const next = (label: string, payload: Record<string, string>) => ({ type: 'Footer', label: `\${data.${label}}`, 'on-click-action': { name: 'data_exchange', payload } })
const layout = (children: unknown[]) => ({ type: 'SingleColumnLayout', children })

// What was chosen on the screens before, handed on: the server keeps nothing
// between one screen and the next, and checks all of it again at the end.
const CARRIED = { type: text('a'), practitioner: text('a') }
const carry = { type: '${data.type}', practitioner: '${data.practitioner}' }

function dayScreen(id: 'DAY' | 'DAY_AFTER_TYPE', title: string) {
  return {
    id,
    title,
    data: {
      ...CARRIED,
      heading: text('Elige el día'),
      visit: text('Seguimiento con Marta Soler'),
      label: text('Día'),
      helper: text('Los días tachados no tienen horas libres.'),
      min_date: text('2027-01-04'),
      max_date: text('2027-03-04'),
      unavailable: { type: 'array', items: { type: 'string' }, __example__: ['2027-01-06'] },
      write_us: text('¿No te va bien ningún día? Escríbenos por el chat.'),
      button: text('Ver horas'),
    },
    layout: layout([
      heading('heading'),
      body('visit'),
      {
        type: 'CalendarPicker',
        name: 'day',
        label: '${data.label}',
        'helper-text': '${data.helper}',
        required: true,
        mode: 'single',
        'min-date': '${data.min_date}',
        'max-date': '${data.max_date}',
        'unavailable-dates': '${data.unavailable}',
      },
      caption('write_us'),
      next('button', { step: 'day', day: '${form.day}', ...carry }),
    ]),
  }
}

function noticeScreen(id: 'NOTICE' | 'NOTICE_AFTER', title: string) {
  return {
    id,
    title,
    terminal: true,
    data: {
      heading: text('Ya has hecho 2 cambios'),
      text: text('Para cambiarla otra vez, escríbenos por el chat y lo vemos contigo.'),
      has_visit: flag(true),
      visit_label: text('Tu cita sigue igual'),
      when: text('martes, 5 de enero, 17:30'),
      visit: text('Seguimiento con Marta Soler'),
      button: text('Volver al chat'),
    },
    layout: layout([
      heading('heading'),
      body('text'),
      caption('visit_label', 'has_visit'),
      body('when', 'has_visit'),
      body('visit', 'has_visit'),
      // Closes the calendar. It still sends a message to the webhook,
      // which this mark tells it to leave out (readCalendarReply).
      { type: 'Footer', label: '${data.button}', 'on-click-action': { name: 'complete', payload: { calendar: 'closed' } } },
    ]),
  }
}

/** The whole flow. `title` is the clinic's name: Meta shows it at the top of every screen. */
export function calendarFlowJson(clinicName: string): Record<string, unknown> {
  const title = clinicName.replace(/\s+/g, ' ').trim().slice(0, 30).trim() || 'QuiroFlow'
  return {
    version: '7.0',
    data_api_version: '3.0',
    routing_model: FLOW_ROUTES,
    screens: [
      {
        id: 'TYPE',
        title,
        data: {
          heading: text('¿Qué necesitas?'),
          types_label: text('Tipo de visita'),
          types: options([{ id: 'a', title: 'Seguimiento' }]),
          practitioners_label: text('¿Con quién?'),
          practitioners: options([{ id: 'a', title: 'Marta Soler' }]),
          button: text('Continuar'),
        },
        layout: layout([
          heading('heading'),
          { type: 'RadioButtonsGroup', name: 'type', label: '${data.types_label}', required: true, 'data-source': '${data.types}' },
          { type: 'RadioButtonsGroup', name: 'practitioner', label: '${data.practitioners_label}', required: true, 'data-source': '${data.practitioners}' },
          next('button', { step: 'type', type: '${form.type}', practitioner: '${form.practitioner}' }),
        ]),
      },
      dayScreen('DAY_AFTER_TYPE', title),
      dayScreen('DAY', title),
      {
        id: 'HOUR',
        title,
        data: {
          ...CARRIED,
          day: text('2027-01-07'),
          heading: text('jueves, 7 de enero'),
          label: text('Horas libres con Marta Soler'),
          few: flag(true),
          many: flag(false),
          few_times: options([{ id: '10:45', title: '10:45' }]),
          many_times: options([{ id: '10:45', title: '10:45' }]),
          write_us: text('¿No te va bien ninguna? Escríbenos por el chat.'),
          button: text('Continuar'),
        },
        layout: layout([
          heading('heading'),
          // One of the two shows, by how many there are. Neither can be
          // required, since a hidden one never has an answer: the server says
          // «Elige una hora» instead.
          { type: 'RadioButtonsGroup', name: 'few_time', label: '${data.label}', required: false, visible: '${data.few}', 'data-source': '${data.few_times}' },
          body('label', 'many'),
          { type: 'Dropdown', name: 'many_time', label: 'Hora / Time / Heure', required: false, visible: '${data.many}', 'data-source': '${data.many_times}' },
          caption('write_us'),
          next('button', { step: 'hour', day: '${data.day}', few_time: '${form.few_time}', many_time: '${form.many_time}', ...carry }),
        ]),
      },
      {
        id: 'REVIEW',
        title,
        terminal: true,
        success: true,
        data: {
          ...CARRIED,
          day: text('2027-01-07'),
          time: text('10:45'),
          heading: text('Revisa tu cita'),
          moves: flag(true),
          before_label: text('Antes'),
          before: text('martes, 5 de enero, 17:30'),
          when_label: text('Ahora'),
          when: text('jueves, 7 de enero, 10:45'),
          visit_label: text('Visita'),
          visit: text('Seguimiento, 20 min'),
          has_practitioner: flag(true),
          practitioner_label: text('Profesional'),
          practitioner_name: text('Marta Soler'),
          where_label: text('Dónde'),
          where: text('Clínica Ejemplo, Calle Mayor 1'),
          has_payment: flag(false),
          payment_label: text('Pago'),
          payment: text('Una sesión de tu bono. Te quedarán 4.'),
          button: text('Confirmar el cambio'),
        },
        layout: layout([
          heading('heading'),
          caption('before_label', 'moves'),
          body('before', 'moves'),
          caption('when_label'),
          body('when'),
          caption('visit_label'),
          body('visit'),
          caption('practitioner_label', 'has_practitioner'),
          body('practitioner_name', 'has_practitioner'),
          caption('where_label'),
          body('where'),
          caption('payment_label', 'has_payment'),
          body('payment', 'has_payment'),
          next('button', { step: 'save', day: '${data.day}', time: '${data.time}', ...carry }),
        ]),
      },
      noticeScreen('NOTICE', title),
      noticeScreen('NOTICE_AFTER', title),
    ],
  }
}

/** What a finished calendar sends to the webhook as a message, or null when it is not one of these. */
export function readCalendarReply(msg: { interactive?: { type?: string; nfm_reply?: { response_json?: string } } }): { token: string | null; closed: boolean } | null {
  const raw = msg.interactive?.nfm_reply?.response_json
  if (!raw) return null
  try {
    const answer = JSON.parse(raw) as { flow_token?: unknown; calendar?: unknown }
    const token = typeof answer.flow_token === 'string' ? answer.flow_token : null
    const closed = answer.calendar === 'closed'
    return token || closed ? { token, closed } : null
  } catch {
    return null
  }
}
