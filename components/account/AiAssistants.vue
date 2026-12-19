<script setup lang="ts">
// Mi cuenta › Asistentes de IA: the assistants this person has connected to
// QuiroFlow (pages/oauth/consent.vue), one row each -- when it was connected
// and when it last asked something -- with Desconectar in its ⋯ (canvas
// «Ajustes 11», 19 Dec 2026). The grants are Supabase Auth's own, read and
// revoked with the person's session; revoking ends the assistant's sessions,
// so its next call gets a 401 and it has to be approved again.
//
// The page only shows this tab to a role allowed to connect assistants.
const supabase = useSupabaseClient()
const t = useT()
const { formatLongDate } = useDates()
const { showToast } = useToast()

interface Assistant {
  clientId: string
  name: string
  grantedAt: string
  lastUsedAt: string | null
}

const assistants = ref<Assistant[] | null>(null)
const failed = ref(false)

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
onMounted(load)

async function disconnect(a: Assistant) {
  const { error } = await supabase.auth.oauth.revokeGrant({ clientId: a.clientId })
  if (error) {
    showToast(t(`Could not disconnect ${a.name}. Try again.`, `No se ha podido desconectar ${a.name}. Inténtalo de nuevo.`), 'error')
    return
  }
  assistants.value = (assistants.value ?? []).filter((x) => x.clientId !== a.clientId)
}

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
// «hoy, 9:40», «ayer, 19:58», or the date.
function usedWhen(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString(locale.value, { hour: 'numeric', minute: '2-digit' })
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const days = Math.floor((startOfToday.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (days <= 0) return t(`used today, ${time}`, `usado hoy, ${time}`)
  if (days === 1) return t(`used yesterday, ${time}`, `usado ayer, ${time}`)
  return t(`used ${formatLongDate(iso)}`, `usado el ${formatLongDate(iso)}`)
}

function menu(a: Assistant) {
  return [{ label: t('Disconnect', 'Desconectar'), action: () => disconnect(a), danger: true, cy: 'account-ai-disconnect' }]
}

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const hint = 'text-[14px] text-ink-500'
</script>

<template>
  <section aria-labelledby="h-asistentes" data-cy="account-ai-assistants">
    <div class="flex items-center gap-3 pb-2">
      <h3 id="h-asistentes" class="flex flex-1 items-center gap-1 text-[13px] text-ink-500">
        {{ t('AI assistants', 'Asistentes de IA') }}
        <UiInfoTip :text="t('Claude, ChatGPT or another assistant you connected to QuiroFlow. It reads as you, with your role, and cannot change anything.', 'Claude, ChatGPT u otro asistente que hayas conectado con QuiroFlow. Consulta como tú, con tu rol, y no puede cambiar nada.')" />
      </h3>
      <a href="https://developers.quiroflow.com/ai-assistants" target="_blank" rel="noopener" class="inline-flex items-center gap-1 text-[13px] text-ink-500 hover:text-ink-900" data-cy="account-ai-how">
        {{ t('How to connect one', 'Cómo conectar uno') }}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>
      </a>
    </div>

    <div class="border-b border-line-row">
      <div v-if="assistants === null" :class="row" aria-hidden="true">
        <UiSkeleton class="h-4 w-32 rounded-ctlSm" />
        <UiSkeleton class="h-3.5 w-64 rounded-ctlSm" />
      </div>
      <p v-else-if="failed" role="alert" :class="row" class="text-[14px] text-danger-text">
        {{ t('The list could not be loaded. Try again in a moment.', 'No se ha podido cargar la lista. Inténtalo de nuevo en un momento.') }}
      </p>
      <p v-else-if="!assistants.length" :class="[row, hint]" data-cy="account-ai-empty">{{ t('None connected.', 'Ninguno conectado.') }}</p>
      <div v-for="a in assistants ?? []" :key="a.clientId" :class="row" data-cy="account-ai-assistant">
        <span :class="labelCol" class="truncate">{{ a.name }}</span>
        <span class="min-w-0 flex-1" :class="hint">
          {{ t(`Connected ${formatLongDate(a.grantedAt)}`, `Conectado el ${formatLongDate(a.grantedAt)}`) }} ·
          {{ a.lastUsedAt ? usedWhen(a.lastUsedAt) : t('not used yet', 'sin usar todavía') }}
        </span>
        <UiMenu :name="a.name" :items="menu(a)" cy="account-ai-menu" />
      </div>
    </div>
  </section>
</template>
