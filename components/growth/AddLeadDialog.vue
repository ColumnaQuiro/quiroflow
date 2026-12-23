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
const formId = useId()
const dirty = computed(() => [name.value, phone.value, email.value, source.value].some((v) => v.trim()))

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

const field = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-900 placeholder:text-ink-faint focus:border-brand focus:outline-none max-sm:text-[16px]'
</script>

<template>
  <UiModal :title="t('Add lead', 'Añadir lead')" size="md" :busy="saving" :keep-on-backdrop="dirty" data-test="add-lead-dialog" @close="emit('close')">
    <form :id="formId" class="flex flex-col gap-3" @submit.prevent="save">
      <label class="flex flex-col gap-1">
        <span class="text-[12px] font-normal text-ink-700">{{ t('Name', 'Nombre') }}</span>
        <input v-model="name" required data-autofocus autocomplete="off" :class="field" data-test="add-lead-name">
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
    </form>
    <template #footer>
      <UiBtn :disabled="saving" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" type="submit" :form="formId" :loading="saving" :disabled="!name.trim()" data-test="add-lead-save">
        {{ saving ? t('Adding…', 'Añadiendo…') : t('Add lead', 'Añadir lead') }}
      </UiBtn>
    </template>
  </UiModal>
</template>
