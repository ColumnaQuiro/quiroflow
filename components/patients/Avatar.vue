<script setup lang="ts">
// A patient's face where their name is: the patients list, the calendar's
// hover card, the app's patient list. The photo is the one set in the
// patient file (PhotoUpload.vue); without one, or when it fails to load, the
// initials stand in, as they did everywhere before.
//
// No request per row: patient-photos is a public bucket (0077_patient_photo),
// so getPublicUrl only builds a string from the path the row already carries
// -- no signed URL to ask for. Each photo is then one image the browser
// fetches lazily, and since its name carries the upload time it is cached for
// a year (PhotoUpload's IMMUTABLE_CACHE_SECONDS).

const props = withDefaults(
  defineProps<{
    firstName?: string | null
    lastName?: string | null
    /** patients.photo_storage_path */
    photoPath?: string | null
    /** What stands in for the photo, where the name is one string (the Inbox). */
    initials?: string | null
    /** Diameter in px. */
    size?: number
    /** 'muted' for someone not in the building yet (the calendar's hover card). */
    tone?: 'brand' | 'muted'
  }>(),
  { firstName: null, lastName: null, photoPath: null, initials: null, size: 32, tone: 'brand' },
)

const supabase = useSupabaseClient()

const letters = computed(() => props.initials || nameInitials({ first_name: props.firstName ?? '', last_name: props.lastName }) || '?')

// A path to a file that is gone (deleted by hand, a failed import) must not
// leave a broken-image icon: it falls back to the initials. Reset when the
// path changes, since a list row component is reused for another patient.
const failed = ref(false)
watch(
  () => props.photoPath,
  () => (failed.value = false),
)
const url = computed(() => (props.photoPath && !failed.value ? supabase.storage.from('patient-photos').getPublicUrl(props.photoPath).data.publicUrl : null))

const box = computed(() => ({ width: `${props.size}px`, height: `${props.size}px`, fontSize: `${Math.round(props.size * 0.38)}px` }))
</script>

<template>
  <span
    aria-hidden="true"
    data-cy="patient-avatar"
    :data-photo="url ? 'yes' : 'no'"
    class="flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold"
    :class="tone === 'muted' ? 'bg-chip-bg text-ink-500' : 'bg-brand-tint text-brand-text'"
    :style="box"
  >
    <img v-if="url" :src="url" alt="" loading="lazy" decoding="async" class="h-full w-full object-cover" @error="failed = true" />
    <template v-else>{{ letters }}</template>
  </span>
</template>
