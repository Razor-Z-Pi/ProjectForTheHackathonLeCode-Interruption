// Design tokens shared by every screen. The colors are the app's THEME: theme() puts them in the
// runtime's table and hands back accessors (colors.accent === "var(--accent)"), so one more
// theme() call re-colors the whole app (a dark mode), and the roles the SDK reads — bg, surface,
// border, text, textMuted, accent — color the kit (tabs, screens, default text) too. A color is a
// CSS string (hex, rgb(), hsl(), a name). Keys of your own sit beside the roles.
// App font: fontFamily in the same call sets the default text font everywhere. font("id") installs
// a registry family (vendored at compile time) and returns its name — no loading code needed:
// theme({ ..., fontFamily: font("manrope") })
export const colors = theme({
  bg: "#101114",
  surface: "#1c1e24",
  border: "#2a2d35",
  text: "#f2f3f5",
  textMuted: "#8a919e",
  accent: "#5b8cff",
  card: "#1c1e24",
  muted: "#8a919e",
  danger: "#e5484d",
})

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24 }

export const radius = { sm: 8, md: 12, lg: 20 }
