<script setup lang="ts">
// Where Supabase Auth's OAuth server sends somebody whose AI assistant
// (Claude, ChatGPT, Cursor... any MCP client) asked to connect to QuiroFlow:
// supabase/config.toml's authorization_url_path, and the same setting in the
// production dashboard. They see which assistant it is and what it can do,
// and approve or refuse; the assistant then reads QuiroFlow as them through
// the clinic MCP server (server/api/mcp.ts).
//
// Both steps go through our own routes rather than Supabase's client API --
// server/utils/oauthConsent.ts says why (two-factor).
definePageMeta({ layout: false })

interface Details {
  authorization_id: string
  client: { name: string; uri: string | null; logo_uri: string | null }
  redirect_uri: string
  can_connect: boolean
  trial_account?: boolean
}

const route = useRoute()
const user = useSupabaseUser()
const store = useAccountStore()
const t = useT()

const authorizationId = computed(() => (typeof route.query.authorization_id === 'string' ? route.query.authorization_id : ''))
const details = ref<Details | null>(null)
const error = ref('')
const deciding = ref<'approve' | 'deny' | null>(null)

const returnHost = computed(() => {
  try {
    return details.value ? new URL(details.value.redirect_uri).host : ''
  } catch {
    return ''
  }
})

function errorText(e: unknown) {
  return (e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Something went wrong. Try connecting the assistant again.', 'Algo ha fallado. Vuelve a conectar el asistente.')
}

onMounted(async () => {
  if (!authorizationId.value) {
    error.value = t('This link is not complete. Start connecting the assistant again.', 'Este enlace no está completo. Vuelve a conectar el asistente.')
    return
  }
  // Signed out: to the login, and back here after it (and after the
  // two-factor code, which /login sends on to).
  if (!user.value) {
    await navigateTo({ path: '/login', query: { next: route.fullPath } }, { replace: true })
    return
  }
  try {
    const answer = await $fetch<Details | { redirect_url: string }>('/api/oauth/authorization', { query: { id: authorizationId.value } })
    // Approved before: straight back to the assistant.
    if ('redirect_url' in answer) window.location.href = answer.redirect_url
    else details.value = answer
  } catch (e) {
    error.value = errorText(e)
  }
})

async function decide(approve: boolean) {
  deciding.value = approve ? 'approve' : 'deny'
  try {
    const { redirect_url } = await $fetch<{ redirect_url: string }>('/api/oauth/decide', {
      method: 'POST',
      body: { authorization_id: authorizationId.value, approve },
    })
    window.location.href = redirect_url
  } catch (e) {
    deciding.value = null
    error.value = errorText(e)
  }
}
</script>

<template>
  <OnboardingLayout :trust="false">
    <template #brand-aside>
      <AuthLangToggle />
    </template>

    <template #heading>
      <h1 class="text-[25px] font-semibold leading-[1.18] tracking-tightTitle text-ink-900 lg:text-[30px]" data-cy="consent-title">
        <template v-if="details">{{ t(`Connect ${details.client.name} to QuiroFlow`, `Conectar ${details.client.name} con QuiroFlow`) }}</template>
        <template v-else>{{ t('Connect an AI assistant', 'Conectar un asistente de IA') }}</template>
      </h1>
      <p v-if="details" class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted lg:text-[15px]">
        {{ t('It will use QuiroFlow as you, with the access your role has.', 'Usará QuiroFlow como tú, con el acceso que tiene tu rol.') }}
        <template v-if="store.teamMember?.full_name">{{ store.teamMember.full_name }}<template v-if="store.accountName"> · {{ store.accountName }}</template></template>
      </p>
    </template>

    <template #form>
      <div class="mt-5 lg:mt-[26px]">
        <p v-if="error" class="text-[14.5px] leading-[1.55] text-ink-700" data-cy="consent-error">{{ error }}</p>

        <div v-else-if="details" class="flex flex-col gap-6">
          <div class="flex flex-col gap-4 text-[14.5px] leading-[1.55]">
            <div>
              <p class="font-medium text-ink-900">{{ t('It can', 'Podrá') }}</p>
              <ul class="mt-1.5 flex flex-col gap-1 text-ink-700">
                <li>{{ t('Find patients and read their contact details', 'Buscar pacientes y ver sus datos de contacto') }}</li>
                <li>{{ t('See appointments and find free times', 'Ver citas y buscar huecos libres') }}</li>
              </ul>
            </div>
            <div>
              <p class="font-medium text-ink-900">{{ t('It cannot', 'No podrá') }}</p>
              <ul class="mt-1.5 flex flex-col gap-1 text-ink-700">
                <li>{{ t('Book, move, cancel or change anything', 'Reservar, mover, cancelar ni cambiar nada') }}</li>
                <li>{{ t('See clinical notes, documents, payments or messages', 'Ver notas clínicas, documentos, pagos ni mensajes') }}</li>
              </ul>
            </div>
            <p class="text-[13.5px] text-ink-muted">
              {{ t('You can disconnect it at any time in Account settings.', 'Puedes desconectarlo cuando quieras en Ajustes de la cuenta.') }}
            </p>
          </div>

          <p v-if="details.trial_account" class="text-[14.5px] leading-[1.55] text-ink-700" data-cy="consent-trial">
            {{ t('AI assistants can be connected once your clinic subscribes. During the free trial no data leaves QuiroFlow.', 'Los asistentes de IA se pueden conectar en cuanto tu clínica se suscriba. Durante la prueba gratuita ningún dato sale de QuiroFlow.') }}
          </p>
          <p v-else-if="!details.can_connect" class="text-[14.5px] leading-[1.55] text-ink-700" data-cy="consent-not-allowed">
            {{ t("Your role doesn't allow connecting AI assistants. An owner can turn on «Connect AI assistants» for it in Settings › Roles.", 'Tu rol no permite conectar asistentes de IA. Un propietario puede activar «Conectar asistentes de IA» en Ajustes › Roles.') }}
          </p>

          <div class="flex flex-col gap-2.5">
            <OnboardingPrimaryButton v-if="details.can_connect" type="button" :loading="deciding === 'approve'" data-cy="consent-approve" @click="decide(true)">
              {{ t('Allow', 'Permitir') }}
            </OnboardingPrimaryButton>
            <OnboardingSecondaryButton :disabled="deciding !== null" data-cy="consent-deny" @click="decide(false)">
              {{ details.can_connect ? t('Cancel', 'Cancelar') : t('Go back', 'Volver') }}
            </OnboardingSecondaryButton>
          </div>

          <p v-if="returnHost" class="text-[13px] text-ink-muted">
            {{ t(`You will return to ${returnHost}.`, `Volverás a ${returnHost}.`) }}
          </p>
        </div>

        <p v-else class="text-sm text-ink-muted">{{ t('Loading…', 'Cargando…') }}</p>
      </div>
    </template>

    <template #preview>
      <OnboardingPreviewCalendar
        eyebrow="QuiroFlow"
        :title="t('Your clinic, in one place', 'Tu clínica, en un solo sitio')"
        :body="t('Calendar, patient records, reminders and invoicing, for every clinic in your practice.', 'Agenda, historiales, recordatorios y facturación, para todas las clínicas de tu consulta.')"
      />
    </template>
  </OnboardingLayout>
</template>
