/**
 * Phase UI: one dark theme (docs/design/new-ui/README.md: "Dark is the only
 * theme designed so far"). The old light and system choices and the glass
 * and grain switch are gone; a browser that stored one of them still gets dark.
 * Shared by the inline script in app/layout.tsx (runs before first paint) and
 * components/theme-provider.tsx.
 */

export type Theme = "dark";
export type ResolvedTheme = "dark";

export const THEME_STORAGE_KEY = "beryl-theme";

export const DEFAULT_THEME: Theme = "dark";

export function parseTheme(_value: string | null | undefined): Theme {
  return DEFAULT_THEME;
}

export function resolveTheme(_theme: Theme): ResolvedTheme {
  return "dark";
}

/** Applies the dark theme to <html>. */
export function applyTheme(root: HTMLElement = document.documentElement) {
  root.classList.add("dark");
  root.style.colorScheme = "dark";
  delete root.dataset.effects;
}

// Same as applyTheme above, inlined because it runs before any bundle loads.
export const themeInitScript = `
(function () {
  try {
    var root = document.documentElement;
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  } catch (e) {}
})();
`;
