<script setup lang="ts">
// The clinic's saved replies, to pick one into the message box. It lives
// inside the composer's + menu (web) and its sheet (app): a button of its own
// in the bar was one more square beside the box, in a different place on
// each, and WhatsApp keeps everything that is not typing or a voice note
// behind the +.
//
// Shared with the staff app (mobile/ resolves components/ too).
import type { Tables } from '~/types/database.types'

type SavedReply = Pick<Tables<'saved_replies'>, 'id' | 'title' | 'body'>

withDefaults(defineProps<{ size?: 'sm' | 'lg' }>(), { size: 'sm' })
const emit = defineEmits<{ pick: [text: string] }>()

const supabase = useSupabaseClient()
const t = useT()
const replies = ref<SavedReply[]>([])
const loaded = ref(false)

onMounted(async () => {
  const { data } = await supabase.from('saved_replies').select('id, title, body').order('title')
  replies.value = (data as SavedReply[]) ?? []
  loaded.value = true
})
</script>

<template>
  <div class="flex flex-col" data-cy="saved-replies-list">
    <p v-if="loaded && replies.length === 0" class="px-3 py-2 text-[12.5px] text-ink-faint">
      {{ t('No saved replies yet. Add them in Settings → Saved Replies.', 'Aún no hay respuestas guardadas. Añádelas en Ajustes → Respuestas guardadas.') }}
    </p>
    <button
      v-for="r in replies"
      :key="r.id"
      type="button"
      class="block w-full rounded-ctl px-3 text-left hover:bg-surface-subtle"
      :class="size === 'lg' ? 'py-2.5' : 'py-1.5'"
      @click="emit('pick', r.body)"
    >
      <p class="font-normal text-ink-700" :class="size === 'lg' ? 'text-[15px]' : 'text-[13px]'">{{ r.title }}</p>
      <p class="truncate text-ink-muted2" :class="size === 'lg' ? 'text-[13px]' : 'text-[12px]'">{{ r.body }}</p>
    </button>
  </div>
</template>
