"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { LogoTile } from "@/components/brand/logo";
import { AccountMenu } from "@/components/nav/account-menu";
import { MAIN_NAV, SHOW_SEARCH, activeNavKey } from "@/components/nav/nav-config";
import { BRAND } from "@/lib/brand";
import { badgeLabel, useNavBadges } from "@/components/nav/nav-badges";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DotBadge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Phase D-1: phone top bar on main screens: the brand mark, then Search (Beryl only),
 * the bell and the avatar menu. Each screen keeps its own title below it
 * until D-2 moves titles into this bar.
 */
export function MobileTopBar() {
  return (
    // z-popover, not z-nav: the account sheet and notification panel open from
    // here and must cover the floating tab bar.
    <header className="sticky top-0 z-popover flex h-14 items-center justify-between bg-bg pl-gutter pr-2 sm:hidden">
      <Link href={BRAND.homePath} aria-label={BRAND.homeLabel} className="flex items-center gap-2 rounded-lg">
        <LogoTile size={32} />
        <span className="font-display text-xl font-medium text-text">{BRAND.name}</span>
      </Link>
      <div className="flex items-center">
        {SHOW_SEARCH && (
          <Link
          href="/search"
          aria-label="Search"
          className="flex h-11 w-11 items-center justify-center rounded-full text-text transition-colors duration-fast hover:bg-surface-raised"
        >
          <Search className="h-[22px] w-[22px]" aria-hidden="true" />
          </Link>
        )}
        <NotificationBell variant="icon" />
        <AccountMenu variant="icon" />
      </div>
    </header>
  );
}

/**
 * Phase D-1: phone bottom tab bar (DESIGN_SPEC.md sections 4 and 7):
 * floating glass, 16 px from the edges and bottom, 68 px high, radius 24;
 * icon and label always; the active item in --accent-text.
 */
export function BottomTabBar() {
  const pathname = usePathname() ?? "";
  const badges = useNavBadges();
  const activeKey = activeNavKey(pathname);

  return (
    <nav
      aria-label="Main"
      className="glass glass-bar fixed inset-x-4 bottom-[calc(16px+env(safe-area-inset-bottom))] z-nav h-tab-bar rounded-bar shadow-overlay sm:hidden"
    >
      <ul className="grid h-full" style={{ gridTemplateColumns: `repeat(${MAIN_NAV.length}, minmax(0, 1fr))` }}>
        {MAIN_NAV.map((item) => {
          const active = activeKey === item.key;
          const count = item.badge ? badges[item.badge] : 0;
          const extra = item.badge ? badgeLabel(item.badge, count) : null;
          const Icon = item.icon;
          return (
            <li key={item.key} className="flex">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={extra ? `${item.label}, ${extra}` : undefined}
                className={cn(
                  "m-1 flex flex-1 flex-col items-center justify-center gap-1 rounded-xl text-xs font-medium transition-colors duration-fast",
                  active ? "text-accent-text" : "text-text-muted hover:text-text"
                )}
              >
                <span className="relative">
                  <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                  {item.badge === "status-unseen" && count > 0 && <DotBadge className="absolute -right-1 -top-0.5" />}
                </span>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
