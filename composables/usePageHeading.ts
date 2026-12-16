// The name a page gives itself in its UiPageHeader, for the top bar.
//
// Since 7 Dec 2026 (canvas MxDXfys64T6RGM8rmFAVMe, «lujo y simplicidad») a
// screen says its name once: in the top bar. The top bar knows the section
// from the route (screenName); UiPageHeader knows the page ("Salas" inside
// Ajustes, "Ingresos y pagos" inside Informes). UiPageHeader publishes its
// title here and the top bar shows "Ajustes / Salas" when the two differ.
export function usePageHeading() {
  return useState<string | null>('page-heading', () => null)
}

// The page's grey figure ("3 pacientes", "45,00 € pendiente"), shown beside
// the name in the top bar rather than under a large title.
export function usePageHeadingMeta() {
  return useState<string | null>('page-heading-meta', () => null)
}
