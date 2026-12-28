<script setup lang="ts">
import { helpBold } from '../../utils/helpAnswer'
// A sentence with the names of screens and buttons in bold.
const props = defineProps<{ text: string }>()
const parts = computed(() => helpBold(props.text))
</script>

<template>
  <span class="whitespace-pre-line [overflow-wrap:anywhere]"><template v-for="(p, i) in parts" :key="i"><strong v-if="p.bold" class="font-medium">{{ p.text }}</strong><template v-else>{{ p.text }}</template></template></span>
</template>
