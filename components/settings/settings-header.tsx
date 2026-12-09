import { TopBar } from "@/components/ui/top-bar";

/** Phase UI: title row for a settings section, with the round back button to Settings. */
export function SettingsHeader({ title, description }: { title: string; description?: string }) {
  return <TopBar className="mb-5" title={title} backHref="/settings" backLabel="Back to Settings" description={description} />;
}
