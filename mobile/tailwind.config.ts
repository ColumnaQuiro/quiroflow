import type { Config } from 'tailwindcss'
import { tokens, touchVariant } from '../tailwind.tokens'

// Same design tokens as the web app (colors, radii, shadows) so shared
// components render identically -- see ../tailwind.tokens.ts.
//
// The TOKENS, deliberately, not ../tailwind.config: that file imports
// 'tailwindcss/plugin', which Node resolves from the repo root, and Xcode
// Cloud installs mobile/ only. Spreading it broke every cloud build the day
// the root config gained a plugin.
//
// The app's own shapes on top of them (see assets/css/main.css): since
// 7 Dec 2026 nothing lifts -- a card sits flat on its hairline, as on the web,
// and the tab bar is no longer a floating capsule. Only the app compiles this
// config, so the shared components change shape here and nowhere else.
//
// The corners are the web's (tailwind.tokens: card/ctl/ctlSm 8, tile 2, pill
// 20). The app had its own, about twice as round (20/14/11/999), until
// 2 Dec 2026: a calendar visit is a 22-36px tile drawn with rounded-ctl, and
// 14px corners on that made every visit a pill -- names cut at both ends and
// no reading of where a visit starts and stops. Bottom sheets keep their
// larger top edge (rounded-t-[22px]), as iOS draws them.
const extend = tokens.theme.extend
export default <Partial<Config>>{
  ...tokens,
  theme: {
    ...tokens.theme,
    extend: {
      ...extend,
      boxShadow: {
        ...extend.boxShadow,
        card: 'none',
        popover: '0 16px 40px rgba(20,21,43,.18)',
        float: 'none',
      },
    },
  },
  // ../utils holds classes too: the look of a field is utils/uiControl.ts.
  content: ['./components/**/*.{vue,js,ts}', './pages/**/*.vue', './layouts/**/*.vue', './app.vue', '../components/**/*.vue', '../utils/**/*.ts'],
  // The shared components size controls with touch:h-11; without the variant
  // they would be 36px on a phone.
  plugins: [touchVariant],
}
