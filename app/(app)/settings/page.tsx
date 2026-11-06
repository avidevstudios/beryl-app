import type { Metadata } from "next";
import Link from "next/link";
import { Bell, ChevronRight, KeyRound, Lock, MonitorSmartphone, Palette, UserCircle, UserX } from "lucide-react";
import { APP_BRAND } from "@/lib/brand";
import { LegalLinks } from "@/components/legal/legal-links";

export const metadata: Metadata = {
  title: "Settings",
  description: "Your profile, privacy, devices, notifications and appearance settings.",
};

// Phase S-1: Privacy and Blocked users are about Beryl's chats and posts; BitKorra leaves them out.
const SOCIAL_ONLY = new Set(["/settings/privacy", "/settings/blocked"]);

const ALL_SECTIONS = [
  { href: "/settings/profile", icon: UserCircle, title: "Profile", description: "Name, bio and photos" },
  { href: "/settings/privacy", icon: Lock, title: "Privacy", description: "Who can message you, see you online, see your status, find you" },
  { href: "/settings/blocked", icon: UserX, title: "Blocked users", description: "People you've blocked" },
  { href: "/settings/sign-in", icon: KeyRound, title: "Sign-in", description: "Your email and sign-in wallets" },
  { href: "/settings/devices", icon: MonitorSmartphone, title: "Devices", description: "Where you're signed in" },
  { href: "/settings/notifications", icon: Bell, title: "Notifications", description: "What you're notified about" },
  { href: "/settings/appearance", icon: Palette, title: "Appearance", description: "Theme, glass and grain" },
];

const SECTIONS = APP_BRAND === "bitkorra" ? ALL_SECTIONS.filter((s) => !SOCIAL_ONLY.has(s.href)) : ALL_SECTIONS;

/** Phase 14 — Settings. */
export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="mb-4 text-lg font-semibold text-text">Settings</h1>
      <nav className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {SECTIONS.map(({ href, icon: Icon, title, description }) => (
          <Link key={href} href={href} className="flex items-center gap-3 p-3 hover:bg-surface-elevated">
            <Icon className="h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-text">{title}</span>
              <span className="block truncate text-xs text-text-muted">{description}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
          </Link>
        ))}
      </nav>
      {/* Phase DOCS */}
      <LegalLinks className="mt-6 px-1" />
    </div>
  );
}
