import type { Metadata } from "next";
import { SettingsHome } from "@/components/settings/settings-home";
import { CONTRACTS_REPO_URL } from "@/lib/bitkorra-onchain";

export const metadata: Metadata = {
  title: "Settings",
  description: "Your profile, privacy, devices, notifications and appearance settings.",
};

/** The public contracts repo; NEXT_PUBLIC_CONTRACTS_REPO_URL only overrides it (as on the BitKorra home page). */
function contractsRepoUrl(): string {
  const v = process.env.NEXT_PUBLIC_CONTRACTS_REPO_URL?.trim();
  return v && v.startsWith("https://") ? v : CONTRACTS_REPO_URL;
}

/** Phase 14: Settings. Phase S-1: BitKorra leaves out Privacy and Blocked (Beryl's chats and posts). Phase UI: the Settings designs. */
export default function SettingsPage() {
  return <SettingsHome contractsRepoUrl={contractsRepoUrl()} />;
}
