<script setup lang="ts">
import { normalizeCalendarColor } from '~/utils/calendarPalette'

// A visit's appointment type, as a bar down the left edge of its row, in the
// colour the calendar paints the type in -- so a list of visits can be scanned
// for its re-exams without reading each one, the way PracticeHub marks them.
// The patient record's Appointments tab and the appointment popup's list of
// upcoming visits both use this one; the row it sits in must be `relative`
// and leave ~12px of left padding for it.
//
// It is inset from the row's top and bottom and drawn as a rounded marker
// rather than a full-height edge, so it reads as a label on the visit and not
// as the row being selected. A visit that did not happen (no-show, cancelled)
// keeps its type's colour but as a dashed bar: the calendar does the same,
// dropping the fill from those blocks. Nothing is drawn with no type, or a
// colour that is not a hex.
//
// Decoration: the type's name is written on the row, so it is aria-hidden.
const props = defineProps<{
  /** appointment_types.color */
  color: string | null | undefined
  /** No-show or cancelled: the dashed bar. */
  missed?: boolean
}>()

const hex = computed(() => normalizeCalendarColor(props.color))
</script>

<template>
  <span
    v-if="hex"
    aria-hidden="true"
    class="appt-type-bar"
    :class="{ 'appt-type-bar-missed': missed }"
    :style="{ '--type-color': hex }"
    data-cy="appt-type-bar"
    :data-state="missed ? 'missed' : 'held'"
  />
</template>

<style>
/* Its colour is data -- the clinic's pick in Settings > Appointment types --
   so it arrives as --type-color, not as a theme token. The edge is the
   calendar's: the colour a step darker in light (calendarBlockColors'
   border), a step lighter in dark, so a soft pastel keeps its shape on white
   and a navy or brown does not sink into the dark page. */
.appt-type-bar {
  position: absolute;
  left: 6px;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 9999px;
  background: var(--type-color);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--type-color) 78%, black);
}
[data-theme='dark'] .appt-type-bar {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--type-color) 70%, white);
}
/* Did not happen: the same colour, dashed -- the calendar's dashed and
   striped blocks for the same two states. */
.appt-type-bar-missed {
  box-shadow: none;
  background: repeating-linear-gradient(
    to bottom,
    color-mix(in srgb, var(--type-color) 85%, black) 0 3px,
    transparent 3px 6px
  );
}
[data-theme='dark'] .appt-type-bar-missed {
  background: repeating-linear-gradient(
    to bottom,
    color-mix(in srgb, var(--type-color) 80%, white) 0 3px,
    transparent 3px 6px
  );
}
</style>
