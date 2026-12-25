<script setup lang="ts">
// "‹ Informes" at the top of every report, back to the list.
//
// It was the text arrow &larr; in nineteen copies of the same link: drawn at
// the font's size and weight (a hairline at 13px), and a 17px-tall target
// beside a 36px button, too small to hit on the front-desk iPad. One
// component, a real chevron and a control-sized hit area.
const t = useT()
</script>

<template>
  <UiBtn
    variant="ghost" to="/reports"
    data-pdf-skip
    class="-ml-2.5"
  >
    <UiChevron dir="left" />
    {{ t('Reports', 'Informes') }}
  </UiBtn>
</template>
