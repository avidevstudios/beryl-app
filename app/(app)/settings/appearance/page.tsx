import { SettingsHeader } from "@/components/settings/settings-header";
import { AppearanceSettings } from "@/components/settings/appearance-settings";

/** Phase 14 — Settings → Appearance. */
export default function AppearancePage() {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Appearance" />
      <AppearanceSettings />
    </div>
  );
}
