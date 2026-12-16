<script setup lang="ts">
// A chat button on the clinic's own website (public/webchat.js), answered
// from the Bandeja -- and by the AI receptionist when it is on. Addressed by
// the booking page's slug, so it needs one before there is a snippet to copy.
//
// «Lujo y simplicidad» (canvas 3): three hairline rows, saved as they change
// -- the switch at once, the greeting when the field is left.

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const enabled = ref(false)
const greeting = ref('')
const savedGreeting = ref('')
const slug = ref('')

// Set only after mount: an origin read during SSR would differ from the
// client's first render, and Vue flags that as a hydration mismatch.
const appOrigin = ref('')
onMounted(() => (appOrigin.value = window.location.origin))

// The closing tag is split: written whole, it would end this <script setup>.
const snippet = computed(() => (slug.value && appOrigin.value ? `<script src="${appOrigin.value}/webchat.js" data-clinic="${slug.value}" async><` + `/script>` : ''))

async function load() {
  const { data } = await supabase.from('accounts').select('webchat_enabled, webchat_greeting, slug').eq('id', store.accountId!).maybeSingle()
  enabled.value = data?.webchat_enabled ?? false
  greeting.value = data?.webchat_greeting ?? ''
  savedGreeting.value = greeting.value
  slug.value = data?.slug ?? ''
  loading.value = false
}
onMounted(load)

async function write(update: { webchat_enabled?: boolean; webchat_greeting?: string | null }) {
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}
async function setEnabled(on: boolean) {
  enabled.value = on
  if (!(await write({ webchat_enabled: on }))) enabled.value = !on
}
async function saveGreeting() {
  const next = greeting.value.trim()
  if (next === savedGreeting.value.trim()) return
  if (await write({ webchat_greeting: next || null })) savedGreeting.value = next
}

async function copy() {
  try {
    await navigator.clipboard.writeText(snippet.value)
    showToast(t('Copied. Paste it before </body> on every page of your website.', 'Copiado. Pégalo antes de </body> en todas las páginas de tu web.'), 'success')
  } catch {
    showToast(t('Could not copy. Select the code and copy it by hand.', 'No se pudo copiar. Selecciona el código y cópialo a mano.'), 'error')
  }
}

const hint = 'text-[13px] leading-snug text-ink-500'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Website chat', 'Chat en tu web')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-8" data-cy="webchat-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Website chat', 'Chat en tu web') }}</h2>
            <p :class="hint">
              {{ t('A chat button on your website. Each visitor who writes becomes a lead, their messages arrive in the Inbox, and the AI receptionist answers them if it is on.', 'Un botón de chat en tu web. Cada visitante que escribe se convierte en lead, sus mensajes llegan a la Bandeja y la recepcionista con IA le contesta si está activada.') }}
            </p>
          </header>

          <template v-if="loading">
            <div v-for="i in 3" :key="i" class="flex min-h-[64px] items-center border-t border-line-row py-2"><UiSkeleton class="h-4 w-56 rounded-ctlSm" /></div>
          </template>
          <section v-else class="flex flex-col">
            <SettingsSwitchRow
              :model-value="enabled"
              tone="ink"
              :title="t('Show the chat on my website', 'Mostrar el chat en mi web')"
              :description="t('Off hides it everywhere, even where the code is still pasted.', 'Apagado lo oculta en todas partes, aunque el código siga pegado.')"
              data-cy="webchat-enabled"
              @update:model-value="setEnabled"
            />
            <div class="flex flex-col gap-2 border-t border-line-row py-3.5">
              <label for="webchat-greeting" class="text-[14.5px] text-ink-900">{{ t('Greeting', 'Saludo') }}</label>
              <span :class="hint">{{ t('The first thing a visitor reads when they open the chat.', 'Lo primero que lee un visitante al abrir el chat.') }}</span>
              <textarea
                id="webchat-greeting"
                v-model="greeting"
                rows="2"
                maxlength="300"
                data-cy="webchat-greeting"
                :placeholder="t('Hi! How can we help you?', '¡Hola! ¿En qué te podemos ayudar?')"
                class="w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none sm:max-w-[520px]"
                @change="saveGreeting"
              />
            </div>
            <div class="flex flex-col gap-2 border-y border-line-row py-3.5">
              <span class="text-[14.5px] text-ink-900">{{ t('Code for your website', 'Código para tu web') }}</span>
              <template v-if="snippet">
                <span :class="hint">{{ t('Paste it once, before </body>, on every page. Whoever manages your website can do it in a minute.', 'Pégalo una vez, antes de </body>, en todas las páginas. Quien lleve tu web lo hace en un minuto.') }}</span>
                <div class="flex items-center gap-2">
                  <code class="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-ctl bg-surface-subtle px-3 py-2 font-mono text-[12.5px] text-ink-700" data-cy="webchat-snippet">{{ snippet }}</code>
                  <button type="button" :class="iconBtn" :title="t('Copy', 'Copiar')" :aria-label="t('Copy', 'Copiar')" data-cy="webchat-copy" @click="copy">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h9" /></svg>
                  </button>
                </div>
              </template>
              <span v-else :class="hint">
                {{ t('Your clinic needs a booking page address first. Set it in', 'Primero tu clínica necesita una dirección de reservas. Ponla en') }}
                <NuxtLink to="/settings/online-booking" class="text-ink-900 underline underline-offset-[3px]">{{ t('Online booking', 'Reserva online') }}</NuxtLink>.
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>
