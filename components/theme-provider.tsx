"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { DEFAULT_THEME, applyTheme, type ResolvedTheme, type Theme } from "@/lib/theme";

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Phase UI: one dark theme, so the provider only makes sure <html> is dark. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    applyTheme();
  }, []);
  return <ThemeContext.Provider value={{ theme: DEFAULT_THEME, resolvedTheme: "dark" }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider.");
  return ctx;
}
