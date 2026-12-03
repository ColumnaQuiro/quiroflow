import type { InjectionKey, Ref } from 'vue'

// Which of the builder's four steps is on screen: the two set-up steps (what
// it is and which channel; when it goes), the flow on the canvas, and the
// review before switching it on. Held by pages/automations/[id].vue and
// shared so a panel deep in the canvas ("Change when") can move it.

export type BuilderStage = 'type' | 'when' | 'flow' | 'review'
export const BUILDER_STAGES: BuilderStage[] = ['type', 'when', 'flow', 'review']
export const BUILDER_STAGE_KEY: InjectionKey<Ref<BuilderStage>> = Symbol('builder-stage')

/** The page's step, or null outside the builder page. */
export function useBuilderStage(): Ref<BuilderStage> | null {
  return inject(BUILDER_STAGE_KEY, null)
}
