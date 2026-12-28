// The design tokens, and nothing that has to be imported to use them.
//
// Split out of tailwind.config.ts so mobile/ can share them. mobile's own
// config used to spread the root config directly, which meant loading a file
// whose second line is `import plugin from 'tailwindcss/plugin'` -- resolved
// from the REPO ROOT, where Xcode Cloud never runs npm ci (it installs
// mobile/ only). Adding the `touch:` variant there therefore broke every
// mobile build with "Cannot find module 'tailwindcss/plugin'", and nothing in
// PR CI noticed, because CI does not build the mobile app.
//
// Anything needing a runtime import belongs in tailwind.config.ts, not here.
import type { Config } from 'tailwindcss'

// Design tokens from the "QuiroFlow UI Redesign" Claude Design handoff.
// Every color is a CSS variable (defined in assets/css/theme.css as an RGB
// triplet, light in :root and dark in [data-theme='dark']) rather than a
// literal hex, so useTheme() can flip the whole app's palette by setting one
// attribute on <html> instead of every screen needing its own dark variant.
function themeColor(variable: string) {
  return `rgb(var(${variable}) / <alpha-value>)`
}

export const tokens = {
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', '"Inter Fallback"', '"Inter Fallback Roboto"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        brand: {
          DEFAULT: themeColor('--color-brand'),
          hover: themeColor('--color-brand-hover'),
          text: themeColor('--color-brand-text'),
          text2: themeColor('--color-brand-text2'),
          tint: themeColor('--color-brand-tint'),
          tintBorder: themeColor('--color-brand-tintBorder'),
          tintDeep: themeColor('--color-brand-tintDeep'),
          tintDeepBorder: themeColor('--color-brand-tintDeepBorder'),
          // Text on a bg-brand fill. Use text-brand-on there, never
          // text-white: the dark palette's brand is light (see theme.css).
          // Its own variable since a clinic can bring its own brand colour
          // to the patient app (utils/clinicBrandPalette.ts): a pale one
          // needs dark text on it while the danger and success fills keep
          // theirs. theme.css points it at --color-on-fill.
          on: themeColor('--color-brand-on'),
        },
        surface: {
          page: themeColor('--color-surface-page'),
          sidebar: themeColor('--color-surface-sidebar'),
          sidebarHover: themeColor('--color-surface-sidebarHover'),
          DEFAULT: themeColor('--color-surface'),
          subtle: themeColor('--color-surface-subtle'),
          subtle2: themeColor('--color-surface-subtle2'),
        },
        // The calendar grid's lines (assets/css/theme.css).
        cal: {
          hour: themeColor('--color-cal-hour'),
          half: themeColor('--color-cal-half'),
          quarter: themeColor('--color-cal-quarter'),
        },
        line: {
          DEFAULT: themeColor('--color-line'),
          control: themeColor('--color-line-control'),
          controlHover: themeColor('--color-line-controlHover'),
          divider: themeColor('--color-line-divider'),
          row: themeColor('--color-line-row'),
          row2: themeColor('--color-line-row2'),
          faint: themeColor('--color-line-faint'),
        },
        ink: {
          900: themeColor('--color-ink-900'),
          800: themeColor('--color-ink-800'),
          700: themeColor('--color-ink-700'),
          600: themeColor('--color-ink-600'),
          550: themeColor('--color-ink-550'),
          500: themeColor('--color-ink-500'),
          450: themeColor('--color-ink-450'),
          muted: themeColor('--color-ink-muted'),
          muted2: themeColor('--color-ink-muted2'),
          faint: themeColor('--color-ink-faint'),
          faint2: themeColor('--color-ink-faint2'),
          faint3: themeColor('--color-ink-faint3'),
        },
        success: {
          text: themeColor('--color-success-text'),
          deep: themeColor('--color-success-deep'),
          accent: themeColor('--color-success-accent'),
          bg: themeColor('--color-success-bg'),
          bg2: themeColor('--color-success-bg2'),
          border: themeColor('--color-success-border'),
          border2: themeColor('--color-success-border2'),
          on: themeColor('--color-on-fill'),
        },
        warning: {
          text: themeColor('--color-warning-text'),
          accent: themeColor('--color-warning-accent'),
          bg: themeColor('--color-warning-bg'),
          bg2: themeColor('--color-warning-bg2'),
          border: themeColor('--color-warning-border'),
          on: themeColor('--color-on-fill'),
        },
        info: {
          text: themeColor('--color-info-text'),
          accent: themeColor('--color-info-accent'),
          bg: themeColor('--color-info-bg'),
          bg2: themeColor('--color-info-bg2'),
          border: themeColor('--color-info-border'),
        },
        danger: {
          text: themeColor('--color-danger-text'),
          bg: themeColor('--color-danger-bg'),
          bg2: themeColor('--color-danger-bg2'),
          bg3: themeColor('--color-danger-bg3'),
          border: themeColor('--color-danger-border'),
          on: themeColor('--color-on-fill'),
        },
        chip: {
          bg: themeColor('--color-chip-bg'),
          bg2: themeColor('--color-chip-bg2'),
          border: themeColor('--color-chip-border'),
          text: themeColor('--color-chip-text'),
        },
        chart: {
          cancelled: themeColor('--color-chart-cancelled'),
          projected: themeColor('--color-chart-projected'),
        },
        toggle: {
          off: themeColor('--color-toggle-off'),
        },
        scrim: themeColor('--color-scrim'),
      },
      borderRadius: {
        // Two corners and a pill (5 Dec 2026): 8px for everything that is not
        // the calendar grid -- controls, cards, dialogs, popovers -- and 2px
        // for the calendar's tiles. 11 vs 8 read as a mistake rather than a
        // hierarchy, so cards and dialogs came down to the controls' 8.
        card: '8px',
        ctl: '8px',
        ctlSm: '8px',
        // Every calendar tile (visits, classes, blocked time, drag and
        // new-visit previews, the "+N more" chips), day and week, web and app.
        // Nearly square: a tile starts and ends on its grid line, back-to-back
        // visits read as one column, and a 15-minute visit loses no width to
        // its corners. 2px rather than 0 so it reads as drawn, not unstyled.
        tile: '2px',
        pill: '20px',
      },
      boxShadow: {
        // No `card` shadow since 28 Dec 2026: what does not float above the page
        // gets a hairline (scripts/check-quiet-style.mjs refuses it).
        popover: '0 12px 32px rgba(20,22,30,.14)',
        drawer: '-16px 0 40px rgba(20,22,30,.12)',
        selected: '0 0 0 3px #EEF0FE',
        // Focus and selected rings for the onboarding form primitives. They
        // reference the brand/danger CSS variables rather than the design's
        // literal rgba(79,70,229,.14), so the ring follows the dark palette
        // the same way the border it sits outside does -- a baked-in indigo
        // glows wrongly against a #0F1014 page.
        focus: '0 0 0 3px rgb(var(--color-brand) / 0.14)',
        focusTile: '0 0 0 3px rgb(var(--color-brand) / 0.13)',
        focusDanger: '0 0 0 3px rgb(var(--color-danger-text) / 0.12)',
      },
      letterSpacing: {
        tightTitle: '-.012em',
      },
    },
  },
} satisfies Partial<Config>

// `touch:` -- sizes for a finger rather than a mouse. The front desk runs on
// an iPad, where every control needs 44px, but a desktop screen of 44px
// controls no longer fits; (pointer: coarse) gives each its own. The site's
// scale is: controls h-9 (36px) with touch:h-11, compact chips and segments
// h-8 (32px) with touch:h-11.
//
// Here rather than in tailwind.config.ts because the mobile app compiles the
// shared components too, and without the variant every `h-9 touch:h-11`
// control there would shrink to 36px on a phone. A plain function is a valid
// Tailwind plugin, so this needs no `tailwindcss/plugin` import -- which is
// the import that broke Xcode Cloud (see the top of this file).
//
// `short:` -- a window 600px tall or less, which is any laptop at 150-200%
// zoom and a phone on its side. Rows of chrome that are fine at full height
// fold away there (the Inbox's filters), so the content still gets the room.
export function touchVariant({ addVariant }: { addVariant: (name: string, definition: string) => void }) {
  addVariant('touch', '@media (pointer: coarse)')
  addVariant('short', '@media (max-height: 600px)')
}
