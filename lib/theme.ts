/**
 * Phase D-1: theme and visual-effects preferences, stored per browser.
 * Shared by the inline script in app/layout.tsx (runs before first paint, so
 * no flash of the wrong theme) and components/theme-provider.tsx.
 */

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "beryl-theme";
/** "off" turns glass and grain off (DESIGN_SPEC.md sections 4 and 5 ask for a switch). */
export const EFFECTS_STORAGE_KEY = "beryl-effects";

/** Dark is the default for a browser that never chose (owner decision, DESIGN_SPEC.md section 2). */
export const DEFAULT_THEME: Theme = "dark";

export function parseTheme(value: string | null | undefined): Theme {
  return value === "light" || value === "dark" || value === "system" ? value : DEFAULT_THEME;
}

export function resolveTheme(theme: Theme, systemPrefersDark: boolean): ResolvedTheme {
  if (theme === "system") return systemPrefersDark ? "dark" : "light";
  return theme;
}

/** Applies a resolved theme and the effects switch to <html>. */
export function applyTheme(resolved: ResolvedTheme, root: HTMLElement = document.documentElement) {
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

export function applyEffects(enabled: boolean, root: HTMLElement = document.documentElement) {
  if (enabled) delete root.dataset.effects;
  else root.dataset.effects = "off";
}

// Same rules as parseTheme / resolveTheme / applyTheme / applyEffects above, inlined
// because it runs before any bundle loads.
export const themeInitScript = `
(function () {
  try {
    var root = document.documentElement;
    var stored = window.localStorage.getItem("${THEME_STORAGE_KEY}");
    var theme = stored === "light" || stored === "dark" || stored === "system" ? stored : "${DEFAULT_THEME}";
    var resolved = theme === "system"
      ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : theme;
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
    if (window.localStorage.getItem("${EFFECTS_STORAGE_KEY}") === "off") root.dataset.effects = "off";
  } catch (e) {}
})();
`;
