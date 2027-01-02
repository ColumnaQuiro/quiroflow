<script setup lang="ts">
import { EMAIL_STARTERS } from '~/utils/emailStarters'
import { blockId, emailDesignHasContent, type EmailDesign } from '~/utils/emailDesign'
import { HINT, SECTION } from '~/utils/automationUi'
import type { EmailTemplate } from '~/composables/useEmailTemplates'

// The email editor's Templates tab: the clinic's saved templates, then
// QuiroFlow's. Picking one copies it into this email -- new block ids, so the
// two never share anything -- after asking, if the email already has words
// in it that would be lost.

const props = defineProps<{ current: EmailDesign; templates: EmailTemplate[]; loaded: boolean; loadError: string; canManage: boolean }>()
const emit = defineEmits<{ apply: [design: EmailDesign, subject: string]; remove: [id: string] }>()
const t = useT()
const { fillText } = useMergeSamples()

const pending = ref<{ key: string; name: string; design: EmailDesign; subject: string } | null>(null)
const removing = ref<string | null>(null)

// The question sits at the top of the tab, and what asks it -- the AI draft,
// a template far down the list -- is often scrolled well below it: brought
// into view, or the email seems to do nothing.
const confirmBox = ref<HTMLElement | null>(null)
watch(pending, (now, before) => {
  if (now && !before) nextTick(() => confirmBox.value?.scrollIntoView({ block: 'nearest' }))
})

function choose(key: string, name: string, design: EmailDesign, subject: string) {
  const copy: EmailDesign = JSON.parse(JSON.stringify(design))
  copy.blocks = copy.blocks.map((b) => ({ ...b, id: blockId() }))
  if (emailDesignHasContent(props.current) && pending.value?.key !== key) {
    pending.value = { key, name, design: copy, subject }
    return
  }
  pending.value = null
  emit('apply', copy, subject)
}
const confirm = () => {
  if (pending.value) emit('apply', pending.value.design, pending.value.subject)
  pending.value = null
}
const ROW = 'group relative -mx-2 flex items-center gap-1 rounded-ctl focus-within:bg-surface-subtle hover:bg-surface-subtle'
const PICK = 'flex min-w-0 flex-1 items-center gap-3 rounded-ctl px-2 py-2 text-left outline-none focus-visible:shadow-focus'
const USE = 'hidden shrink-0 rounded-ctl border border-line-control bg-surface px-2.5 py-1 text-[13px] text-ink-900 group-focus-within:block group-hover:block'
</script>

<template>
  <div class="flex flex-col gap-6" data-test="email-templates">
    <div v-if="pending" ref="confirmBox" class="flex flex-col gap-2.5 border-b border-line-divider pb-5 text-[13.5px] leading-snug text-ink-900" role="alertdialog" data-test="email-template-confirm">
      {{ t(`Replace this email with "${pending.name}"? What it says now is lost.`, `¿Cambiar este email por «${pending.name}»? Lo que dice ahora se pierde.`) }}
      <span class="flex gap-2">
        <UiBtn size="sm" variant="strong" data-test="email-template-confirm-yes" @click="confirm">{{ t('Replace', 'Cambiar') }}</UiBtn>
        <UiBtn size="sm" variant="ghost" @click="pending = null">{{ t('Keep mine', 'Dejar el mío') }}</UiBtn>
      </span>
    </div>

    <AutomationsEmailAiWrite v-if="canManage" @drafted="(design, subject) => choose(`ai-${Date.now()}`, t('the AI draft', 'el borrador de IA'), design, subject)" />

    <section v-if="loadError || templates.length" class="flex flex-col gap-1.5">
      <h3 :class="SECTION">{{ t('Yours', 'Tuyas') }}</h3>
      <p v-if="loadError" class="text-[13px] text-danger-text">{{ loadError }}</p>
      <ul class="flex flex-col">
        <li v-for="tpl in templates" :key="tpl.id" :class="ROW">
          <button type="button" :class="PICK" :data-test="`email-template-${tpl.id}`" @click="choose(tpl.id, tpl.name, tpl.design, tpl.subject)">
            <AutomationsEmailTemplateThumb />
            <span class="min-w-0 flex-1">
              <span class="block text-[14.5px] leading-tight text-ink-900">{{ tpl.name }}</span>
              <span class="mt-0.5 block truncate text-[13px] text-ink-muted">{{ fillText(tpl.subject) || t('No subject', 'Sin asunto') }}</span>
            </span>
            <span v-if="removing !== tpl.id" :class="USE" aria-hidden="true">{{ t('Use', 'Usar') }}</span>
          </button>
          <template v-if="canManage">
            <UiBtn v-if="removing === tpl.id" size="sm" variant="ghost" tone="danger" data-test="email-template-remove-yes" @click="emit('remove', tpl.id); removing = null">{{ t('Delete', 'Borrar') }}</UiBtn>
            <UiIconBtn v-else icon="trash" tone="danger" class="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100" :label="t(`Delete template ${tpl.name}`, `Borrar la plantilla ${tpl.name}`)" data-test="email-template-remove" @click="removing = tpl.id" />
          </template>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-1.5">
      <h3 :class="SECTION">{{ t('From QuiroFlow', 'De QuiroFlow') }}</h3>
      <ul class="flex flex-col">
        <li v-for="s in EMAIL_STARTERS" :key="s.key" :class="ROW">
          <button type="button" :class="PICK" :data-test="`email-starter-${s.key}`" @click="choose(s.key, t(s.name[0], s.name[1]), s.design(), s.subject)">
            <AutomationsEmailTemplateThumb />
            <span class="min-w-0 flex-1">
              <span class="block text-[14.5px] leading-tight text-ink-900">{{ t(s.name[0], s.name[1]) }}</span>
              <span class="mt-0.5 block text-[13px] leading-snug text-ink-muted">{{ t(s.description[0], s.description[1]) }}</span>
            </span>
            <span :class="USE" aria-hidden="true">{{ t('Use', 'Usar') }}</span>
          </button>
        </li>
      </ul>
    </section>
    <p :class="HINT">{{ t('Using one replaces what the email says. "Save as template" is under ···.', 'Al usar una, sustituye lo que hay en el email. «Guardar como plantilla» está en ···.') }}</p>
  </div>
</template>
