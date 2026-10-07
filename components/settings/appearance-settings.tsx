"use client";

import { ChoiceList } from "@/components/settings/choice-list";
import { useTheme } from "@/components/theme-provider";

/** Phase 14 — theme choice, remembered in this browser only (components/theme-provider.tsx). */
export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  return (
    <ChoiceList
      name="theme"
      legend="Theme"
      hint="Saved in this browser only."
      value={theme}
      onChange={setTheme}
      choices={[
        { value: "system", label: "System", description: "Follow your device's light or dark setting." },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ]}
    />
  );
}
