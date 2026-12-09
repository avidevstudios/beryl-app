"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { LogoTile, Wordmark } from "@/components/brand/logo";
import { AccountMenu } from "@/components/nav/account-menu";
import { DemoPill } from "@/components/demo/demo-banner";
import { MAIN_NAV, SHOW_SEARCH, activeNavKey, isActive } from "@/components/nav/nav-config";
import { BRAND } from "@/lib/brand";
import { badgeLabel, useNavBadges } from "@/components/nav/nav-badges";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DotBadge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const rowClass = (active: boolean) =>
  cn(
    "relative flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-[15px] font-semibold transition-colors duration-fast",
    active ? "bg-accent/12 text-text" : "text-text-2 hover:bg-surface hover:text-text"
  );

/**
 * Phase UI: the side menu from 1024 px: the logo and word mark, the same
 * items as the phone tab bar (active row on accent-soft with a teal icon),
 * Search (Beryl) and Notifications under a line, the account row at the
 * bottom. Solid page colour with a 1 px line on the right.
 */
export function SideNav() {
  const pathname = usePathname() ?? "";
  const badges = useNavBadges();
  const activeKey = activeNavKey(pathname);
  const searchActive = isActive(pathname, ["/search"]);

  return (
    <nav
      aria-label="Main"
      className="fixed inset-y-0 left-0 z-nav hidden w-sidebar flex-col overflow-y-auto border-r border-border bg-bg px-4 py-6 lg:flex"
    >
      <Link href={BRAND.homePath} className="mb-8 flex items-center gap-2.5 rounded-xl px-1" aria-label={BRAND.homeLabel}>
        <LogoTile size={38} />
        <Wordmark />
      </Link>

      <ul className="flex flex-col gap-1">
        {MAIN_NAV.map((item) => {
          const active = activeKey === item.key;
          const count = item.badge ? badges[item.badge] : 0;
          const extra = item.badge ? badgeLabel(item.badge, count) : null;
          const Icon = item.icon;
          return (
            <li key={item.key}>
              <Link href={item.href} aria-current={active ? "page" : undefined} aria-label={extra ? `${item.label}, ${extra}` : undefined} className={rowClass(active)}>
                <Icon className={cn("h-5 w-5 shrink-0", active ? "text-accent" : "text-text-muted")} aria-hidden="true" />
                <span className="flex-1">{item.label}</span>
                {item.badge === "status-unseen" && count > 0 && <DotBadge />}
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex flex-col gap-1 border-t border-border pt-5">
        {SHOW_SEARCH && (
          <Link href="/search" aria-current={searchActive ? "page" : undefined} className={rowClass(searchActive)}>
            <Search className={cn("h-5 w-5", searchActive ? "text-accent" : "text-text-muted")} aria-hidden="true" />
            Search
          </Link>
        )}
        <NotificationBell variant="row" active={isActive(pathname, ["/notifications"])} />
      </div>

      <div className="mt-auto border-t border-border pt-4">
        {/* Phase UI: the demo pill on the same line as the avatar and name. */}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <AccountMenu variant="row" />
          </div>
          <DemoPill />
        </div>
      </div>
    </nav>
  );
}
