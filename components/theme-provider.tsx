"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_THEME,
  EFFECTS_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyEffects,
  applyTheme,
  parseTheme,
  resolveTheme,
  type ResolvedTheme,
  type Theme,
} from "@/lib/theme";

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  /** Glass and grain (Settings → Appearance). */
  effects: boolean;
  setEffects: (enabled: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or blocked storage: the choice lasts for this page only.
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(DEFAULT_THEME);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("dark");
  const [effects, setEffectsState] = useState(true);

  useEffect(() => {
    const initial = parseTheme(readStorage(THEME_STORAGE_KEY));
    setThemeState(initial);
    const resolved = resolveTheme(initial, systemPrefersDark());
    setResolvedTheme(resolved);
    applyTheme(resolved);
    const effectsOn = readStorage(EFFECTS_STORAGE_KEY) !== "off";
    setEffectsState(effectsOn);
    applyEffects(effectsOn);
  }, []);

  useEffect(() => {
    if (theme !== "system" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      const resolved = resolveTheme("system", media.matches);
      setResolvedTheme(resolved);
      applyTheme(resolved);
    };
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [theme]);

  const setTheme = (next: Theme) => {
    setThemeState(next);
    writeStorage(THEME_STORAGE_KEY, next);
    const resolved = resolveTheme(next, systemPrefersDark());
    setResolvedTheme(resolved);
    applyTheme(resolved);
  };

  const setEffects = (enabled: boolean) => {
    setEffectsState(enabled);
    writeStorage(EFFECTS_STORAGE_KEY, enabled ? "on" : "off");
    applyEffects(enabled);
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, effects, setEffects }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider.");
  return ctx;
}
