// The app's tab bar — declare it here ONCE; the design canvas discovers it from this file:
//
//   export const mainTabs = defineTabs({
//     home: { label: "Home", icon: assetIcon("lucide:house") },
//     news: { label: "News", icon: assetIcon("lucide:newspaper") },
//   })
//
// `defineTabs` is an SDK global — the standard themed bar, the same look the built app's UITabs
// renders. The KEYS are screen ids — each tab's root screen (screens/<key>.ts), in tab order,
// literals only. Icons are always `assetIcon("pack:name")` calls — never hand-written
// `{ svg }` objects (those silently render blank).
//
// Every screen that shows the bar mounts it with a literal tab id — tab roots AND pushed details
// that keep the bar:
//
//   export default () => mainTabs.screen("news", [ ...content ])
//
// …or `mainTabs.bar("news")` when the screen owns its whole layout. A screen that doesn't mount
// it is a full-screen push (bar hidden). Never draw meta.json edges between tab screens — the bar
// already navigates; the board renders it as a rail + lanes.
//
// Restyle via the theme: theme({ primaryColor, mutedColor, tabbarBg, screenBg }) in shared/tokens.ts
// recolors every screen's bar (and the built app's UITabs) at once. Keep the defineTabs({...})
// declaration and the .screen("<tab>", …) / .bar("<tab>") call shapes intact — the canvas parses them.
