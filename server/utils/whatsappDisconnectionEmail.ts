// The email that tells a clinic its WhatsApp stopped working in QuiroFlow, and
// how to put it right. Pure: tests/unit reads it.

import { disconnectionReason } from '../../utils/whatsappDisconnection'

const INTEGRATIONS_URL = 'https://app.quiroflow.com/settings/integrations'

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}

export function whatsappDisconnectedEmail(opts: {
  language: 'es' | 'en'
  ownerName: string | null
  clinicName: string
  event: string
  reason: string | null
}): { subject: string; html: string } {
  const es = opts.language === 'es'
  const firstName = escapeHtml((opts.ownerName ?? '').trim().split(/\s+/)[0] ?? '')
  const clinic = escapeHtml(opts.clinicName)
  const why = disconnectionReason(opts.event, opts.reason)

  const lines = es
    ? [
        `Hola${firstName ? ` ${firstName}` : ''},`,
        `El WhatsApp de <strong>${clinic}</strong> se ha desconectado de QuiroFlow. Hasta que lo vuelvas a conectar no salen las confirmaciones, los recordatorios ni los mensajes automáticos, y lo que te escriban puede no llegar a la Bandeja.`,
        `Motivo: ${why.es}`,
        'Para recuperarlo, ten a mano el móvil de la clínica, entra en Ajustes › Integraciones y pulsa «Volver a conectar» en WhatsApp. Elige el mismo número. Las conversaciones que ya tienes se quedan.',
        'Mientras tanto, revisa los chats en el móvil: puede haber mensajes que no han llegado a QuiroFlow.',
      ]
    : [
        `Hi${firstName ? ` ${firstName}` : ''},`,
        `WhatsApp for <strong>${clinic}</strong> has been disconnected from QuiroFlow. Until you reconnect it, confirmations, reminders and automatic messages do not go out, and what people write to you may not reach the Inbox.`,
        `Reason: ${why.en}`,
        'To get it back, have the clinic phone to hand, go to Settings › Integrations and press “Reconnect” on WhatsApp. Pick the same number. The conversations you already have stay.',
        'Meanwhile, check the chats on the phone: there may be messages that never reached QuiroFlow.',
      ]

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;color:#15171E">
      ${lines.map((l) => `<p style="font-size:15px;line-height:1.55">${l}</p>`).join('\n      ')}
      <p style="margin:22px 0">
        <a href="${INTEGRATIONS_URL}" style="display:inline-block;background:#4F46E5;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:11px 18px;border-radius:8px">${es ? 'Volver a conectar' : 'Reconnect'}</a>
      </p>
      <p style="font-size:13px;line-height:1.55;color:#6B7180">${es ? '¿Necesitas ayuda? Escríbenos a hola@quiroflow.com.' : 'Need a hand? Write to hola@quiroflow.com.'}</p>
    </div>`

  return { subject: es ? 'Tu WhatsApp se ha desconectado de QuiroFlow' : 'Your WhatsApp has been disconnected from QuiroFlow', html }
}
