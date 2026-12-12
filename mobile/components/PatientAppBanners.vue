<script setup lang="ts">
import type { PatientAppBanner } from '../../composables/usePatientAppExtras'

// The clinic's banners (Settings › App de pacientes › Avisos), one shape at a
// time: 'card' on Inicio under the next visit, 'top' as a strip along the top
// of every patient screen, 'modal' over everything when the app opens.
//
// The newest live banner of the shape is shown. A strip or a window closed
// with its X stays closed on this phone (localStorage); a card goes when its
// date passes or the clinic removes it.
// bookingEnabled: from the caller's usePatientAppInfo, which is a read of its own each time it is called.
const props = defineProps<{ shape: PatientAppBanner['shape']; bookingEnabled: boolean }>()

const t = useT()
const supabase = useSupabaseClient()
const { banners, features } = usePatientAppExtras()

const DISMISSED_KEY = 'qf_banners_closed'
const dismissed = ref<string[]>([])
onMounted(() => {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]')
    dismissed.value = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    dismissed.value = []
  }
})

const banner = computed(() => banners.value.find((b) => b.shape === props.shape && !dismissed.value.includes(b.id)) ?? null)

function close() {
  if (!banner.value) return
  // The last fifty are plenty: a clinic does not run more banners than that.
  dismissed.value = [banner.value.id, ...dismissed.value].slice(0, 50)
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed.value))
  } catch {
    // Private mode: it shows again next time, which is harmless.
  }
}

const imageUrl = computed(() => (banner.value?.image_path ? supabase.storage.from('clinic-logos').getPublicUrl(banner.value.image_path).data.publicUrl : null))

const ROUTES: Record<string, string> = { book: '/book', visits: '/visits', bonos: '/visits', messages: '/messages', care: '/care' }
// A button to book only while the clinic lets patients book.
const action = computed(() => {
  const b = banner.value
  if (!b?.button_label || !b.button_action) return null
  if (b.button_action === 'url') return b.button_url ? { href: b.button_url } : null
  if (b.button_action === 'book' && !props.bookingEnabled) return null
  // Nor to a part of the app the clinic hides.
  if ((b.button_action === 'messages' || b.button_action === 'care' || b.button_action === 'bonos') && !features.value[b.button_action]) return null
  const to = ROUTES[b.button_action]
  return to ? { to } : null
})

function follow() {
  if (props.shape !== 'card') close()
}
</script>

<template>
  <template v-if="banner">
    <!-- Franja arriba -->
    <div v-if="shape === 'top'" class="flex items-center gap-2 border-b border-line bg-brand-tint px-4 py-2 text-[13px] text-ink-900" data-cy="patient-banner-top">
      <span class="min-w-0 flex-1 truncate">{{ banner.title }}</span>
      <a v-if="action?.href" :href="action.href" target="_blank" rel="noopener" class="shrink-0 font-normal text-brand-text" @click="follow">{{ banner.button_label }}</a>
      <NuxtLink v-else-if="action?.to" :to="action.to" class="shrink-0 font-normal text-brand-text" @click="follow">{{ banner.button_label }}</NuxtLink>
      <button type="button" class="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center text-ink-muted" :aria-label="t('Close', 'Cerrar')" @click="close">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
      </button>
    </div>

    <!-- Ventana -->
    <div v-else-if="shape === 'modal'" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" data-cy="patient-banner-modal" role="dialog" aria-modal="true" :aria-label="banner.title">
      <div class="relative w-full max-w-sm overflow-hidden rounded-card bg-surface shadow-popover">
        <button type="button" class="absolute right-2 top-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-surface/90 text-ink-900" :aria-label="t('Close', 'Cerrar')" @click="close">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
        </button>
        <img v-if="imageUrl" :src="imageUrl" alt="" class="aspect-[16/9] w-full object-cover" />
        <div class="p-5">
          <p class="pr-8 text-[17px] font-semibold text-ink-900">{{ banner.title }}</p>
          <p v-if="banner.body" class="mt-1.5 text-[14px] leading-snug text-ink-700">{{ banner.body }}</p>
          <a v-if="action?.href" :href="action.href" target="_blank" rel="noopener" class="mt-4 flex h-11 items-center justify-center rounded-ctl bg-brand text-[14px] font-normal text-brand-on" @click="follow">{{ banner.button_label }}</a>
          <NuxtLink v-else-if="action?.to" :to="action.to" class="mt-4 flex h-11 items-center justify-center rounded-ctl bg-brand text-[14px] font-normal text-brand-on" @click="follow">{{ banner.button_label }}</NuxtLink>
        </div>
      </div>
    </div>

    <!-- Tarjeta -->
    <div v-else class="overflow-hidden rounded-card border border-line bg-surface shadow-card" data-cy="patient-banner-card">
      <img v-if="imageUrl" :src="imageUrl" alt="" class="aspect-[16/7] w-full object-cover" />
      <div class="p-4">
        <p class="text-[15px] font-semibold text-ink-900">{{ banner.title }}</p>
        <p v-if="banner.body" class="mt-1 text-[13.5px] leading-snug text-ink-muted">{{ banner.body }}</p>
        <div v-if="action" class="mt-2 flex justify-end">
          <a v-if="action.href" :href="action.href" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center text-[14px] font-normal text-brand-text">{{ banner.button_label }}</a>
          <NuxtLink v-else-if="action.to" :to="action.to" class="inline-flex min-h-11 items-center text-[14px] font-normal text-brand-text">{{ banner.button_label }}</NuxtLink>
        </div>
      </div>
    </div>
  </template>
</template>
