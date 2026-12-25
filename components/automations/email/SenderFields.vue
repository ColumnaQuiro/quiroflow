<script setup lang="ts">
import { EMAIL_FROM_OPTIONS, EMAIL_REPLY_TO_OPTIONS, emailFromOf, emailReplyToOf } from '~/utils/automationFallback'
import { HINT, LABEL, NOTE } from '~/utils/automationUi'

// Who an automated email says it is from, and where a reply goes: an email
// step's config.from / config.reply_to (or its fallback email's). The address
// it goes out from is always QuiroFlow's sending address -- only the name
// beside it changes -- so this never asks for one.

// compact: the email editor's header, where the two fields sit in its own row
// of fields (display: contents) and only a warning is said under them.
const props = defineProps<{ config: Record<string, any>; compact?: boolean }>()
const emit = defineEmits<{ update: [patch: Record<string, any>] }>()
const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()

const from = computed(() => emailFromOf(props.config))
const replyTo = computed(() => emailReplyToOf(props.config))

// The clinic's general email, from Settings > Clinics, which is where replies
// go unless the step says otherwise.
const clinicEmail = ref<string | null>(null)
onMounted(async () => {
  const id = store.currentClinicId ?? store.clinics[0]?.id
  if (!id) return
  const { data } = await supabase.from('clinics').select('email').eq('id', id).maybeSingle()
  clinicEmail.value = (data as { email?: string | null } | null)?.email?.trim() || null
})
const clinicName = computed(() => store.currentClinic?.name ?? '')

function setFrom(kind: string) {
  emit('update', { from: kind === 'custom' ? { kind, name: from.value.kind === 'custom' ? from.value.name : '' } : kind === 'clinic' ? undefined : { kind } })
}
function setReplyTo(kind: string) {
  emit('update', { reply_to: kind === 'custom' ? { kind, email: replyTo.value.kind === 'custom' ? replyTo.value.email : '' } : undefined })
}
const customEmailInvalid = computed(() => replyTo.value.kind === 'custom' && !!replyTo.value.email.trim() && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(replyTo.value.email.trim()))
</script>

<template>
  <div :class="compact ? 'contents' : 'grid gap-3 sm:grid-cols-2'" data-test="email-sender">
    <div class="flex flex-col gap-1.5">
      <label :class="LABEL">
        {{ t('From', 'De') }}
        <UiSelect class="w-full min-w-0" :model-value="from.kind" data-test="email-from" @update:model-value="setFrom(String($event))">
          <option v-for="o in EMAIL_FROM_OPTIONS" :key="o.value" :value="o.value">{{ o.value === 'clinic' && clinicName ? `${t(o.label[0], o.label[1])} (${clinicName})` : t(o.label[0], o.label[1]) }}</option>
        </UiSelect>
      </label>
      <UiInput
        v-if="from.kind === 'custom'"
        class="w-full min-w-0"
        :model-value="from.name"
        maxlength="70"
        :placeholder="t('The name the inbox shows', 'El nombre que se ve en la bandeja')"
        :aria-label="t('Sender name', 'Nombre del remitente')"
        data-test="email-from-name"
        @update:model-value="emit('update', { from: { kind: 'custom', name: String($event) } })"
      />
      <p v-if="!compact" :class="HINT">{{ from.kind === 'practitioner' ? t("Each patient's usual practitioner; the clinic for anyone without one.", 'El profesional habitual de cada paciente; la clínica para quien no tenga.') : t("The clinic's name, the patient's usual practitioner, or another name.", 'El nombre de la clínica, el profesional habitual del paciente u otro nombre.') }}</p>
    </div>
    <div class="flex flex-col gap-1.5">
      <label :class="LABEL">
        {{ t('If they reply, it goes to', 'Si responden, llega a') }}
        <UiSelect class="w-full min-w-0" :model-value="replyTo.kind" data-test="email-reply-to" @update:model-value="setReplyTo(String($event))">
          <option v-for="o in EMAIL_REPLY_TO_OPTIONS" :key="o.value" :value="o.value">{{ o.value === 'clinic' && clinicEmail ? clinicEmail : t(o.label[0], o.label[1]) }}</option>
        </UiSelect>
      </label>
      <UiInput
        v-if="replyTo.kind === 'custom'"
        class="w-full min-w-0"
        type="email"
        :model-value="replyTo.email"
        placeholder="recepcion@clinica.es"
        :aria-label="t('Reply-to address', 'Dirección para las respuestas')"
        data-test="email-reply-to-address"
        @update:model-value="emit('update', { reply_to: { kind: 'custom', email: String($event) } })"
      />
      <p v-if="customEmailInvalid" :class="NOTE">{{ t("That is not an email address, so replies go to the clinic's email.", 'Eso no es una dirección de email, así que las respuestas van al email de la clínica.') }}</p>
      <p v-else-if="replyTo.kind === 'clinic' && !clinicEmail" :class="NOTE" data-test="email-reply-to-missing">{{ t('The clinic has no email in Settings > Clinics, so a reply reaches nobody. Add one there, or write another address.', 'La clínica no tiene email en Ajustes > Clínicas, así que una respuesta no le llega a nadie. Añádelo allí o escribe otra dirección.') }}</p>
      <p v-else-if="!compact" :class="HINT">{{ t("The clinic's general email, or another one.", 'El email general de la clínica, u otro.') }}</p>
    </div>
  </div>
</template>
