<script setup lang="ts">
// Settings > API & Tokens: making a token, in a side panel over the page
// rather than a form at the bottom of it. Emits the raw token once; the page
// shows it for copying and it is never readable again.
import { API_SCOPES } from '~/utils/apiContract'

const emit = defineEmits<{ created: [raw: string]; close: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

const formId = useId()
const name = ref('')
const appName = ref('')
const appContact = ref('')
const selectedScopes = ref<string[]>([])
const expiresInDays = ref('')
const creating = ref(false)
// Something typed: a click outside no longer closes it (Escape and the cross still do).
const dirty = computed(() => !!(name.value || appName.value || appContact.value || expiresInDays.value || selectedScopes.value.length))
const error = ref('')

// Grouped exactly as the portal's Authentication page groups them, from the
// same list the server authorises against.
const scopeGroups = computed(() => {
  const groups = new Map<string, (typeof API_SCOPES)[number][]>()
  for (const scope of API_SCOPES) groups.set(scope.group, [...(groups.get(scope.group) ?? []), scope])
  return [...groups.entries()]
})

// Generated entirely client-side: the raw token is shown to the user once
// and never sent anywhere except in this one insert (as a hash) -- the
// server only ever sees and stores the sha256 digest, never the raw value.
async function create() {
  if (creating.value) return
  error.value = ''
  if (!name.value.trim()) {
    error.value = t("Give the token a name so you remember what it's for.", 'Ponle un nombre al token para recordar para qué sirve.')
    return
  }
  if (selectedScopes.value.length === 0) {
    error.value = t('Choose at least one thing it can do. A token with no scopes cannot call anything.', 'Elige al menos una cosa que pueda hacer. Un token sin permisos no puede llamar a nada.')
    return
  }
  creating.value = true

  const { raw, hash, prefix } = await newApiTokenSecret()

  const days = Number(expiresInDays.value)
  const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null

  const { error: insertError } = await supabase.from('api_tokens').insert({
    account_id: store.accountId!,
    name: name.value.trim(),
    token_hash: hash,
    token_prefix: prefix,
    scopes: [...selectedScopes.value],
    app_name: appName.value.trim() || null,
    app_contact: appContact.value.trim() || null,
    expires_at: expiresAt,
    created_by: store.teamMember?.id ?? null,
  })
  creating.value = false
  if (insertError) {
    error.value = insertError.message
    return
  }
  emit('created', raw)
}

</script>

<template>
  <UiSheet :title="t('New token', 'Nuevo token')" width="sm" cy="token-panel" :busy="creating" :keep-on-backdrop="dirty" @close="emit('close')">
    <form :id="formId" class="flex flex-col gap-4" @submit.prevent="create">
      <UiField :label="t('Name', 'Nombre')">
        <UiInput v-model="name" type="text" data-autofocus data-cy="token-name" :placeholder="t('e.g. Booking widget', 'p. ej. Widget de reservas')" />
      </UiField>
      <UiField :label="t('Expires', 'Caduca')">
        <UiSelect v-model="expiresInDays" data-cy="token-expires">
          <option value="">{{ t('Never', 'Nunca') }}</option>
          <option value="30">{{ t('In 30 days', 'En 30 días') }}</option>
          <option value="90">{{ t('In 90 days', 'En 90 días') }}</option>
          <option value="365">{{ t('In a year', 'En un año') }}</option>
        </UiSelect>
      </UiField>
      <fieldset class="flex flex-col gap-2.5">
        <legend class="mb-1 text-[13px] font-semibold text-ink-700">{{ t('What it can do', 'Qué puede hacer') }}</legend>
        <p class="-mt-1 text-[12.5px] leading-snug text-ink-muted">{{ t('Only what the integration needs. A token that cannot read receipts cannot leak them.', 'Solo lo que necesite la integración. Un token que no puede leer recibos no puede filtrarlos.') }}</p>
        <div v-for="[group, scopes] in scopeGroups" :key="group" class="flex flex-col gap-1.5 rounded-ctl border border-line-row px-3 py-2.5">
          <strong class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ group }}</strong>
          <label v-for="scope in scopes" :key="scope.key" class="flex items-start gap-2 text-[13.5px] text-ink-700">
            <input v-model="selectedScopes" type="checkbox" :value="scope.key" data-cy="token-scope" class="mt-0.5 h-4 w-4 rounded border-line-control text-brand focus:ring-brand/30" />
            <span>{{ t(scope.en, scope.es) }} <code class="ml-1 font-mono text-[11.5px] text-ink-faint">{{ scope.key }}</code></span>
          </label>
        </div>
      </fieldset>
      <details>
        <summary class="cursor-pointer text-[13px] font-semibold text-ink-muted">{{ t('Who built it (optional)', 'Quién lo ha hecho (opcional)') }}</summary>
        <div class="mt-2.5 flex flex-col gap-2.5">
          <UiInput v-model="appName" type="text" :placeholder="t('Integration name', 'Nombre de la integración')" :aria-label="t('Integration name', 'Nombre de la integración')" />
          <UiInput v-model="appContact" type="email" :placeholder="t('Developer contact', 'Contacto del desarrollador')" :aria-label="t('Developer contact', 'Contacto del desarrollador')" />
        </div>
      </details>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="token-error">{{ error }}</p>
    </form>
    <template #footer>
      <UiBtn :disabled="creating" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" type="submit" :form="formId" data-cy="token-create" :loading="creating">{{ creating ? t('Creating…', 'Creando…') : t('Create token', 'Crear token') }}</UiBtn>
    </template>
  </UiSheet>
</template>
