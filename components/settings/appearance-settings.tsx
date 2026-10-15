"use client";

import { ChoiceList } from "@/components/settings/choice-list";
import { SwitchRow } from "@/components/settings/switch-row";
import { useTheme } from "@/components/theme-provider";

/** Phase 14 — theme choice, remembered in this browser only (components/theme-provider.tsx). D-1 adds the glass and grain switch. */
export function AppearanceSettings() {
  const { theme, setTheme, effects, setEffects } = useTheme();
  return (
    <div className="flex flex-col gap-4">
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
      <div className="rounded-lg border border-border bg-surface px-3">
        <SwitchRow
          label="Glass and grain"
          description="The see-through tab bar and the paper texture behind pages. Turn off for a plain, solid look."
          checked={effects}
          onChange={setEffects}
        />
      </div>
    </div>
  );
}
