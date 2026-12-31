import type { Ref } from 'vue'
import { utcOffsetLabel, zoneFromId, zoneNameIn } from '../utils/timeZones'

/** "Canarias (UTC)": a time zone as the interface's language names it, following its id. */
export function useZoneLabel(id: Ref<string>) {
  const { preference } = useLang()
  return computed(() => `${zoneNameIn(zoneFromId(id.value), preference.value).city} (${utcOffsetLabel(id.value)})`)
}
