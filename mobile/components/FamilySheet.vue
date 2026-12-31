<script setup lang="ts">
// Family accounts: whose app this is right now, and the people the clinic has
// linked to this login as a pile of photos (AccountPile.vue). Changing person
// is all this sheet is for, so the pile spreads by itself as it opens. The web
// portal lists the same people (components/patient/FamilyList.vue).
//
// Initials, not photos: a patient's photo is the clinic's, taken for its own
// record, and the app has never shown it to them.
const emit = defineEmits<{ close: [] }>()
const t = useT()
const { active, people, switchTo } = useFamily()

const toAccount = (p: FamilyPerson) => ({
  id: p.patientId,
  name: personName(p),
  where: describeFamilyPerson(p, t),
  label: p.firstName,
  note: describeFamilyPerson(p, t),
  initials: personInitials(p),
  tone: p.isSelf ? ('plain' as const) : ('family' as const),
  cy: `family-person-${p.firstName}`,
})
const current = computed(() => (active.value ? toAccount(active.value) : null))
const rest = computed(() => people.value.filter((p) => p.patientId !== active.value?.patientId).map(toAccount))

// The screen behind changes once the photos have traded places; closing the
// sheet before that still changes it.
const TRADE_MS = 700
let chosen: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
function choose(patientId: string) {
  chosen = patientId
  timer = setTimeout(close, TRADE_MS)
}
function close() {
  clearTimeout(timer)
  if (chosen) switchTo(chosen)
  chosen = null
  emit('close')
}
</script>

<template>
  <AppSheet framed :label="t('Whose account', 'Ver la cuenta de')" cy="family-sheet" @close="close">
    <div class="min-h-0 overflow-y-auto" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)">
      <AccountPile v-if="current" :current="current" :others="rest" start-open @pick="choose" />
      <p class="px-5 py-3.5 text-[14px] leading-snug text-ink-muted">{{ t('Book, pay and check in for the people the clinic has linked to you.', 'Reserva, paga y avisa de tu llegada por las personas que la clínica ha vinculado contigo.') }}</p>
      <NuxtLink to="/account" class="flex min-h-14 items-center justify-between gap-3 border-t border-line-row px-5 text-[17px] text-ink-900 active:bg-surface-subtle" data-cy="family-my-account" @click="close">
        {{ t('My account', 'Mi cuenta') }}
        <AppChevron dir="right" :size="16" class="shrink-0 text-ink-muted" />
      </NuxtLink>
    </div>
  </AppSheet>
</template>
