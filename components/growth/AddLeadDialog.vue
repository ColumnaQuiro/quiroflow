<script setup lang="ts">
// "Add lead": someone who phoned or walked in, put on the board by hand.
// The button was there from the first board and did nothing; the endpoint
// it was meant for (server/api/growth/leads/index.post.ts) already existed.
const emit = defineEmits<{ close: []; created: [id: string] }>()
const t = useT()
const store = useAccountStore()
const { showToast } = useToast()

const CHANNELS = computed(() => [
  { value: 'phone', label: t('Phone call', 'Llamada') },
  { value: 'walk_in', label: t('Walk-in', 'En persona') },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'web', label: t('Website', 'Web') },
])

const name = ref('')
const phone = ref('')
const email = ref('')
const channel = ref('phone')
const source = ref('')
const saving = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
onMounted(() => nameInput.value?.focus())

async function save() {
  if (!name.value.trim() || saving.value) return
  saving.value = true
  try {
    const res = await useStaffFetch<{ id: string }>('/api/growth/leads', {
      method: 'POST',
      body: {
        fullName: name.value.trim(),
        phone: phone.value.trim() || undefined,
        email: email.value.trim() || undefined,
        channel: channel.value,
        source: source.value.trim() || undefined,
        clinicId: store.currentClinicId ?? undefined,
      },
    })
    emit('created', res.id)
  } catch {
    showToast(t('Could not add the lead. Try again.', 'No se ha podido añadir el lead. Inténtalo de nuevo.'), 'error')
  } finally {
    saving.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))

const field = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-900 placeholder:text-ink-faint focus:border-brand focus:outline-none max-sm:text-[16px]'
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 sm:items-center sm:p-4" v-backdrop-close="() => emit('close')">
    <form
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-lead-title"
      data-test="add-lead-dialog"
      class="flex max-h-[92dvh] w-full flex-col gap-3 overflow-y-auto rounded-t-[20px] bg-surface p-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] shadow-drawer sm:max-w-md sm:rounded-card sm:pb-5 sm:shadow-popover"
      @submit.prevent="save"
    >
      <div class="flex items-center justify-between">
        <h2 id="add-lead-title" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Add lead', 'Añadir lead') }}</h2>
        <button type="button" class="-mr-2 flex h-11 w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" :aria-label="t('Close', 'Cerrar')" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
      </div>

      <label class="flex flex-col gap-1">
        <span class="text-[12px] font-normal text-ink-700">{{ t('Name', 'Nombre') }}</span>
        <input ref="nameInput" v-model="name" required autocomplete="off" :class="field" data-test="add-lead-name">
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1">
          <span class="text-[12px] font-normal text-ink-700">{{ t('Phone', 'Teléfono') }}</span>
          <input v-model="phone" type="tel" inputmode="tel" autocomplete="off" :class="field" data-test="add-lead-phone">
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[12px] font-normal text-ink-700">Email</span>
          <input v-model="email" type="email" inputmode="email" autocomplete="off" :class="field">
        </label>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1">
          <span class="text-[12px] font-normal text-ink-700">{{ t('How they got in touch', 'Cómo contactó') }}</span>
          <select v-model="channel" :class="field" data-test="add-lead-channel">
            <option v-for="c in CHANNELS" :key="c.value" :value="c.value">{{ c.label }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[12px] font-normal text-ink-700">{{ t('Source (optional)', 'Origen (opcional)') }}</span>
          <input v-model="source" autocomplete="off" :placeholder="t('A friend, a flyer…', 'Un amigo, un folleto…')" :class="field">
        </label>
      </div>

      <div class="mt-1 flex justify-end gap-2">
        <UiBtn type="button" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" type="submit" :disabled="!name.trim() || saving" data-test="add-lead-save">
          {{ saving ? t('Adding…', 'Añadiendo…') : t('Add lead', 'Añadir lead') }}
        </UiBtn>
      </div>
    </form>
  </div>
</template>
