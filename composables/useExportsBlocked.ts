// Whether this account may not export (store.exportsBlocked: a free trial, or
// a trial that ended without paying). A page disables its export buttons on
// it and puts <ExportTrialTip /> beside them; the server refuses the same
// exports itself (assertDataExportAllowed), so this is the screen's half.
export function useExportsBlocked() {
  const store = useAccountStore()
  return computed(() => store.exportsBlocked)
}
