import { requireLeads } from '~/server/utils/requireGrowth'
import { formatLeadMoney } from '~/server/utils/leads'
import { accountCurrency } from '~/server/utils/accountMoney'

// Lead conversations for the Inbox.
//
// These are rows in whatsapp_messages carrying a lead_id -- the same table
// the patient threads come from, which is what makes "one person, one
// thread" true rather than aspirational. The Inbox merges this list into the
// one it already renders.
//
// Only WhatsApp threads exist today. The design also draws Instagram, web
// chat and email; none of them has a transport, an inbound webhook or a
// place to put a message, so no conversation on those channels can exist
// yet and none is invented here.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireLeads(event)

  // Each lead with only its newest message, in one query: `!inner` keeps
  // leads that have written or been written to, and the embedded order and
  // limit apply per lead. This was two round trips -- the newest thousand
  // messages, then their leads -- at ~300 ms each from the Netlify function.
  // The account's currency (accounts.region), for each lead's value: read
  // alongside the leads rather than after them.
  const currencyRead = accountCurrency(supabase, teamMember.account_id)
  // When somebody last wrote in each, an automatic send aside: what the app's
  // Inbox orders by, and since when they wait for an answer. Without it (a
  // failed read) the newest message stands in.
  const activityRead = supabase.rpc('inbox_lead_activity', { p_account_id: teamMember.account_id }).then((r) => r.data ?? [])
  const { data: leads, error } = await supabase
    .from('leads')
    .select(
      'id, full_name, phone, source, stage, ai_state, estimated_value_cents, patient_id, ai_taken_over_at, ai_draft_body, photo_storage_path, team_members:ai_taken_over_by(full_name), whatsapp_messages!inner(direction, body_preview, channel, created_at, status, media_type)',
    )
    .eq('account_id', teamMember.account_id)
    .is('deleted_at', null)
    // A converted lead's thread is the patient's now: conversion folds the
    // lead's messages into it (20261012055054), and listing the lead too was
    // the same person twice -- with replies landing in whichever row was open.
    .is('patient_id', null)
    .order('created_at', { referencedTable: 'whatsapp_messages', ascending: false })
    .limit(1, { referencedTable: 'whatsapp_messages' })

  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  const currency = await currencyRead
  const activity = new Map((await activityRead).map((r) => [r.lead_id, r]))

  const conversations = (leads ?? [])
    .map((lead) => {
      const last = lead.whatsapp_messages[0]!
      const times = activity.get(lead.id)
      const waitingSince = times ? times.waiting_since : last.direction === 'inbound' ? last.created_at : null
      const initials = lead.full_name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')

      return {
        key: `lead:${lead.id}`,
        leadId: lead.id,
        name: lead.full_name,
        initials: initials || '?',
        // Their Instagram photo, when there is one (server/utils/instagramPhoto.ts).
        photoPath: lead.photo_storage_path,
        channel: last.channel,
        aiState: lead.ai_state,
        takenOverBy: lead.team_members?.full_name ?? null,
        // Unread means the same thing it does for a patient thread: they wrote
        // and nobody has answered since, an automatic send aside. Whether I
        // have read it is the Inbox's to say, against waitingSince.
        unread: waitingSince !== null,
        waitingSince,
        lastMessageAt: last.created_at,
        lastActivityAt: times?.last_activity_at ?? last.created_at,
        // For the "window closing" pill (utils/inboxReplyWindow.ts), which
        // needs who wrote last after `unread` has been read away.
        lastDirection: last.direction,
        lastMediaType: last.media_type,
        preview: last.body_preview ?? '',
        // A dry-run rule records what it WOULD have sent as an outbound row,
        // so the newest row on a lead in test mode is routinely a message
        // nobody received. Unmarked, this list says the clinic said it.
        previewWasNotSent: last.status === 'would_send',
        // A reply the receptionist wrote and nobody has decided on. Since the
        // tick started writing these unprompted, a draft can appear on a
        // thread nobody opened -- so the list has to say which rows are
        // waiting on a person, or the drafts help only whoever goes looking.
        // The text is not sent: this is a flag, and the list is not where
        // somebody should be reading a reply before approving it.
        hasDraft: Boolean(lead.ai_draft_body),
        source: lead.source,
        stage: lead.stage,
        value: formatLeadMoney(lead.estimated_value_cents, currency),
        patientId: lead.patient_id,
        phone: lead.phone,
      }
    })
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))

  return { conversations }
})
