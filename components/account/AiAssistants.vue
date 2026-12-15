<script setup lang="ts">
// Account settings › AI assistants: the assistants this person has
// connected to QuiroFlow (pages/oauth/consent.vue), when each last asked
// something, and Disconnect. The grants are Supabase Auth's own, read and
// revoked with the person's session; revoking ends the assistant's sessions,
// so its next call gets a 401 and it has to be approved again.
const supabase = useSupabaseClient()
const t = useT()
const { formatShortDate } = useDates()
const { can } = usePermission()

interface Assistant {
  clientId: string
  name: string
  grantedAt: string
  lastUsedAt: string | null
}

const assistants = ref<Assistant[] | null>(null)
const failed = ref(false)
const disconnecting = ref<string | null>(null)

async function load() {
  failed.value = false
  const { data: grants, error } = await supabase.auth.oauth.listGrants()
  if (error) {
    failed.value = true
    assistants.value = []
    return
  }
  // Last use from the activity log (each person reads their own rows).
  const clientIds = (grants ?? []).map((g) => g.client.id)
  const lastUsed = new Map<string, string>()
  if (clientIds.length) {
    const { data } = await supabase
      .from('ai_assistant_requests')
      .select('client_id, created_at')
      .in('client_id', clientIds)
      .order('created_at', { ascending: false })
      .limit(200)
    for (const row of data ?? []) if (!lastUsed.has(row.client_id)) lastUsed.set(row.client_id, row.created_at)
  }
  assistants.value = (grants ?? []).map((g) => ({
    clientId: g.client.id,
    name: g.client.name || t('AI assistant', 'Asistente de IA'),
    grantedAt: g.granted_at,
    lastUsedAt: lastUsed.get(g.client.id) ?? null,
  }))
}

async function disconnect(clientId: string) {
  disconnecting.value = clientId
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId })
  disconnecting.value = null
  if (error) {
    failed.value = true
    return
  }
  assistants.value = (assistants.value ?? []).filter((a) => a.clientId !== clientId)
}

function day(iso: string) {
  return formatShortDate(new Date(iso))
}

onMounted(() => {
  if (can('ai_assistants')) load()
})
</script>

<template>
  <section id="asistentes" aria-labelledby="h-asistentes" data-cy="account-ai-assistants" class="flex scroll-mt-6 flex-col rounded-card border border-line bg-surface">
    <div class="px-4 pb-4 pt-5 sm:px-6">
      <h2 id="h-asistentes" class="text-[16px] font-semibold text-ink-900">{{ t('AI assistants', 'Asistentes de IA') }}</h2>
      <p class="mt-1 text-[13px] text-ink-muted">
        {{ t('Claude, ChatGPT or another assistant you connected to QuiroFlow. It reads as you, with your role, and cannot change anything.', 'Claude, ChatGPT u otro asistente que hayas conectado con QuiroFlow. Consulta como tú, con tu rol, y no puede cambiar nada.') }}
        <a href="https://developers.quiroflow.com/ai-assistants" target="_blank" rel="noopener" class="text-brand-text hover:text-brand-hover">{{ t('How to connect one', 'Cómo conectar uno') }}</a>
      </p>
    </div>

    <p v-if="!can('ai_assistants')" class="border-t border-line-divider px-4 py-4 text-[13.5px] text-ink-muted sm:px-6" data-cy="account-ai-not-allowed">
      {{ t("Your role doesn't allow connecting AI assistants. An owner can turn on «Connect AI assistants» for it in Settings › Roles.", 'Tu rol no permite conectar asistentes de IA. Un propietario puede activar «Conectar asistentes de IA» en Ajustes › Roles.') }}
    </p>

    <p v-else-if="assistants === null" class="border-t border-line-divider px-4 py-4 text-[13.5px] text-ink-muted sm:px-6">{{ t('Loading…', 'Cargando…') }}</p>

    <p v-else-if="!assistants.length && !failed" class="border-t border-line-divider px-4 py-4 text-[13.5px] text-ink-muted sm:px-6" data-cy="account-ai-empty">
      {{ t('None connected.', 'Ninguno conectado.') }}
    </p>

    <ul v-else>
      <li
        v-for="a in assistants"
        :key="a.clientId"
        class="flex flex-col gap-3 border-t border-line-divider px-4 py-4 sm:flex-row sm:items-center sm:px-6"
        data-cy="account-ai-assistant"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-[14px] font-semibold text-ink-900">{{ a.name }}</p>
          <p class="text-[12.5px] text-ink-muted">
            {{ t(`Connected ${day(a.grantedAt)}`, `Conectado el ${day(a.grantedAt)}`) }} ·
            {{ a.lastUsedAt ? t(`last used ${day(a.lastUsedAt)}`, `último uso el ${day(a.lastUsedAt)}`) : t('not used yet', 'sin usar todavía') }}
          </p>
        </div>
        <UiBtn class="shrink-0 self-start sm:self-auto" :disabled="disconnecting === a.clientId" data-cy="account-ai-disconnect" @click="disconnect(a.clientId)">
          {{ disconnecting === a.clientId ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar') }}
        </UiBtn>
      </li>
    </ul>

    <p v-if="failed" class="border-t border-line-divider px-4 py-4 text-[13.5px] text-danger-text sm:px-6">
      {{ t('The list could not be loaded. Try again in a moment.', 'No se ha podido cargar la lista. Inténtalo de nuevo en un momento.') }}
    </p>
  </section>
</template>
