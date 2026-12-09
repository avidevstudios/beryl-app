"use client";

import { useState } from "react";
import { Bell, Coins, Eye, Code, FileText, KeyRound, LogOut, MonitorSmartphone, Palette, Shield, UserCircle, UserX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { NavRow } from "@/components/ui/nav-row";
import { SectionLabel, TopBar } from "@/components/ui/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { logOut } from "@/components/nav/account-menu";
import { LegalLinks } from "@/components/legal/legal-links";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCurrency } from "@/hooks/beryva/use-prices";
import { APP_BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

const STATUS_WHO: Record<string, string> = { everyone: "Everyone", contacts: "My contacts", friends: "Friends", custom: "Chosen people" };

/**
 * Phase UI: the Settings designs (docs/design/new-ui/beryl/Settings.html and
 * bitkorra/Settings.html): rows in cards under small caps labels, then Sign
 * out. Beryl: Account, Privacy, App. BitKorra (no chats or posts): your name
 * at the top, Account (with Security), Preferences, About.
 */
export function SettingsHome({ contractsRepoUrl }: { contractsRepoUrl: string }) {
  const me = useCurrentUser().data?.user;
  const [currency, setCurrency] = useCurrency();
  const [leaving, setLeaving] = useState(false);
  const korra = APP_BRAND === "bitkorra";

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col px-5 pb-6 pt-6">
      <TopBar title="Settings" backHref={korra ? "/wallet" : me ? `/u/${me.userId}` : "/chat"} backLabel={korra ? "Back to Wallet" : "Back to your profile"} />

      {korra && me && (
        <div className="mt-[18px] flex items-center gap-3">
          <Avatar src={me.avatarUrl} name={me.name} size="lg" className="h-14 w-14" />
          <span className="min-w-0">
            <span className="block truncate text-lg font-extrabold text-text">{me.name}</span>
            <span className="block truncate text-[13px] text-accent-text">@{me.username}</span>
          </span>
        </div>
      )}

      <nav aria-label="Settings">
        <SectionLabel>Account</SectionLabel>
        <div className="card-list">
          <NavRow icon={<UserCircle />} title="Profile" subtitle={korra ? "Name and photo" : "Name, photo, bio"} href="/settings/profile" />
          <NavRow icon={<KeyRound />} title="Sign-in" subtitle={korra ? "Email and wallets" : "Email and linked wallets"} href="/settings/sign-in" />
          {korra && <NavRow icon={<Shield />} title="Security" subtitle="PIN, passkeys, devices" href="/wallet/security" />}
          <NavRow icon={<MonitorSmartphone />} title="Devices" subtitle="Where you're signed in" href="/settings/devices" />
        </div>

        {!korra && (
          <>
            <SectionLabel>Privacy</SectionLabel>
            <div className="card-list">
              <NavRow
                icon={<Eye />}
                title="Who sees my status"
                subtitle={me ? `${STATUS_WHO[me.privacy.whoCanSeeStatus] ?? "Your choice"}. Messages, last seen and finding you too.` : "Messages, last seen and finding you too"}
                href="/settings/privacy"
              />
              <NavRow icon={<UserX />} title="Blocked" subtitle="People you've blocked" href="/settings/blocked" />
            </div>
          </>
        )}

        <SectionLabel>{korra ? "Preferences" : "App"}</SectionLabel>
        <div className="card-list">
          {korra && (
            <NavRow
              icon={<Coins />}
              title="Show amounts in"
              subtitle={currency === "usd" ? "US dollars. Tap for naira." : "Naira. Tap for US dollars."}
              onClick={() => setCurrency(currency === "usd" ? "ngn" : "usd")}
              trailing={<span className="text-[13px] font-semibold text-accent-text">{currency === "usd" ? "USD" : "NGN"}</span>}
            />
          )}
          <NavRow icon={<Bell />} title="Notifications" subtitle={korra ? "Payments, tips, P2P" : "Messages, calls, tips"} href="/settings/notifications" />
          <NavRow icon={<Palette />} title="Appearance" subtitle="Dark" href="/settings/appearance" />
          {!korra && <NavRow icon={<FileText />} title="Terms, privacy and risk" href="/terms" />}
        </div>

        {korra && (
          <>
            <SectionLabel>About</SectionLabel>
            <div className="card-list">
              <NavRow icon={<FileText />} title="Terms, privacy and risk" href="/terms" />
              <NavRow icon={<Code />} title="Open-source contracts" subtitle={contractsRepoUrl.replace(/^https:\/\//, "")} href={contractsRepoUrl} external />
            </div>
          </>
        )}
      </nav>

      <button
        type="button"
        disabled={leaving}
        onClick={() => {
          setLeaving(true);
          void logOut().catch(() => setLeaving(false));
        }}
        className={cn(buttonVariants({ variant: "destructive", size: "lg" }), "mt-[18px] w-full")}
      >
        <LogOut className="h-5 w-5" aria-hidden="true" /> {leaving ? "Signing out…" : "Sign out"}
      </button>
      <LegalLinks className="mt-6 px-1" />
    </div>
  );
}
