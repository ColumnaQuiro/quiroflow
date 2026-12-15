// The app's confirm and alert, drawn by AppConfirmHost (mounted once in
// app.vue). The question itself lives in the shared useConfirm()
// (composables/useConfirm.ts at the repo root), so a composable shared with
// the web can ask through the same state and this host draws it.
export function useAppConfirm() {
  return useConfirm()
}
