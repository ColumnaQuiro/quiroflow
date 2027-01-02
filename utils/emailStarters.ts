// QuiroFlow's own email templates, offered beside the clinic's saved ones in
// the email editor's Templates tab. Written in Spanish, for a chiropractic
// clinic, like the automation templates (utils/automationTemplates.ts); the
// clinic changes the words before using one. An image block is left empty
// on purpose: an empty image sends nothing, and the editor shows where one
// can go.

import { blockId, DEFAULT_FOOTER_HTML, type EmailBlock, type EmailDesign } from './emailDesign'
import type { Pair } from './automationCatalog'

export interface EmailStarter {
  key: string
  name: Pair
  description: Pair
  subject: string
  design: () => EmailDesign
}

const header = (): EmailBlock => ({ id: blockId(), type: 'header', align: 'center' })
const heading = (text: string): EmailBlock => ({ id: blockId(), type: 'heading', text, align: 'left' })
const text = (html: string): EmailBlock => ({ id: blockId(), type: 'text', html })
const image = (): EmailBlock => ({ id: blockId(), type: 'image', src: '', alt: '', link: null })
const button = (label: string, kind: 'booking' | 'review' | 'pay' = 'booking'): EmailBlock => ({ id: blockId(), type: 'button', text: label, link: { kind }, align: 'center' })
const footer = (): EmailBlock => ({ id: blockId(), type: 'footer', html: DEFAULT_FOOTER_HTML })

export const EMAIL_STARTERS: EmailStarter[] = [
  {
    key: 'payment',
    name: ['Payment reminder', 'Recordatorio de pago'],
    description: ['Invoice, amount and a button to pay', 'Factura, importe y botón de pago'],
    subject: 'Tu factura {{invoice_number}} de {{clinic_name}}',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        text('<p>Hola {{first_name}},</p><p>Te recordamos que la factura {{invoice_number}} tiene pendientes {{invoice_amount_owed}}. Puedes pagarla con tarjeta con el botón de abajo.</p><p>Si ya la has pagado, no hagas caso de este mensaje. ¡Gracias!</p>'),
        button('Pagar ahora', 'pay'),
        footer(),
      ],
    }),
  },
  {
    key: 'birthday',
    name: ['Birthday', 'Cumpleaños'],
    description: ['A greeting with a picture', 'Felicitación con foto'],
    subject: '¡Feliz cumpleaños, {{first_name}}!',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        image(),
        heading('¡Feliz cumpleaños, {{first_name}}!'),
        text('<p>Todo el equipo de {{clinic_name}} te desea un día estupendo.</p>'),
        footer(),
      ],
    }),
  },
  {
    key: 'miss_you',
    name: ['We miss you', 'Te echamos de menos'],
    description: ['For someone who has not been in for months', 'Para quien lleva meses sin venir'],
    subject: '{{first_name}}, hace {{time_since_last_visit}} que no te vemos',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        heading('Hola {{first_name}}, te echamos de menos'),
        text('<p>Han pasado {{time_since_last_visit}} desde tu última visita. Si quieres retomar el cuidado de tu espalda, aquí estamos.</p>'),
        button('Reservar mi cita'),
        footer(),
      ],
    }),
  },
  {
    key: 'welcome',
    name: ['Welcome', 'Bienvenida'],
    description: ['Before their first visit', 'Antes de su primera visita'],
    subject: '{{first_name}}, te esperamos en {{clinic_name}}',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        heading('Hola {{first_name}}, nos alegra conocerte'),
        text('<p>Tu primera visita es el {{next_appointment}}. Ven con ropa cómoda y, si tienes radiografías o informes, tráelos.</p><p>Nos encontrarás en {{clinic_address}}.</p>'),
        footer(),
      ],
    }),
  },
  {
    key: 'newsletter',
    name: ['Newsletter', 'Boletín'],
    description: ['A heading, two pieces of news and a button', 'Título, dos noticias y un botón'],
    subject: 'Novedades de {{clinic_name}}',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        image(),
        heading('Este mes en la clínica'),
        text('<p>Cuéntales qué hay de nuevo: un horario, una persona nueva en el equipo, un consejo para la postura en el trabajo.</p>'),
        {
          id: blockId(),
          type: 'columns',
          columns: [
            { image: null, html: '<p><b>Consejo del mes</b></p><p>Una pausa de dos minutos cada hora delante del ordenador.</p>' },
            { image: null, html: '<p><b>Horario</b></p><p>Abrimos también los sábados por la mañana.</p>' },
          ],
        },
        button('Reservar una cita'),
        footer(),
      ],
    }),
  },
  {
    key: 'letter',
    name: ['Plain letter', 'Carta sencilla'],
    description: ['Reads like a personal email', 'Se lee como un email personal'],
    subject: '{{first_name}}, un mensaje de {{clinic_name}}',
    design: () => ({
      version: 1,
      blocks: [
        text('<p>Hola {{first_name}}:</p><p>Escribe aquí tu mensaje.</p><p>Un saludo,<br>{{practitioner_first_name}}</p>'),
        footer(),
      ],
    }),
  },
  {
    key: 'check_up',
    name: ['Check-up reminder', 'Recordatorio de revisión'],
    description: ['For someone whose next visit is due', 'Para quien le toca volver'],
    subject: '{{first_name}}, ¿cómo va esa espalda?',
    design: () => ({
      version: 1,
      preheader: 'Han pasado unos meses desde tu última visita',
      blocks: [
        header(),
        heading('Hola {{first_name}}, hace tiempo que no te vemos'),
        text('<p>Tu última visita fue en {{last_visit_month}}. Si la espalda vuelve a avisar, mejor no esperar: {{practitioner_first_name}} tiene huecos esta semana.</p>'),
        button('Reservar mi cita'),
        footer(),
      ],
    }),
  },
  {
    key: 'offer',
    name: ['Offer or bono', 'Oferta o bono'],
    description: ['With its conditions under the button', 'Con sus condiciones bajo el botón'],
    subject: '{{first_name}}, una propuesta para ti',
    design: () => ({
      version: 1,
      blocks: [
        header(),
        image(),
        heading('Bono de 10 sesiones'),
        text('<p>Para seguir con tu plan de cuidado con un precio mejor por sesión.</p>'),
        button('Lo quiero'),
        { id: blockId(), type: 'divider' },
        text('<p>Válido hasta fin de mes. Pregunta en recepción por las condiciones.</p>'),
        footer(),
      ],
    }),
  },
]
