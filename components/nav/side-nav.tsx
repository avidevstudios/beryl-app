"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { LogoTile } from "@/components/brand/logo";
import { AccountMenu } from "@/components/nav/account-menu";
import { MAIN_NAV, SHOW_SEARCH, activeNavKey, isActive } from "@/components/nav/nav-config";
import { BRAND } from "@/lib/brand";
import { badgeLabel, useNavBadges } from "@/components/nav/nav-badges";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DotBadge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Phase D-1: the left navigation from 640 px (DESIGN_SPEC.md section 7):
 * an 88 px rail on tablets (icon above label) and a 240 px sidebar from
 * 1024 px (icon + label rows, Search and Notifications under a divider, the
 * account row at the bottom). Solid, not glass: nothing scrolls behind it.
 */
export function SideNav() {
  const pathname = usePathname() ?? "";
  const badges = useNavBadges();
  const activeKey = activeNavKey(pathname);
  const searchActive = isActive(pathname, ["/search"]);

  return (
    <nav
      aria-label="Main"
      className="fixed inset-y-0 left-0 z-nav hidden w-rail flex-col overflow-y-auto border-r-hairline border-border bg-bg py-4 sm:flex lg:w-sidebar lg:px-3"
    >
      <Link href={BRAND.homePath} className="mx-auto mb-6 flex items-center gap-3 rounded-lg lg:mx-0 lg:px-2" aria-label={BRAND.homeLabel}>
        <LogoTile size={40} />
        <span className="hidden font-display text-[22px] font-medium text-text lg:inline">{BRAND.name}</span>
      </Link>

      <ul className="flex flex-col items-center gap-1 lg:items-stretch">
        {MAIN_NAV.map((item) => {
          const active = activeKey === item.key;
          const count = item.badge ? badges[item.badge] : 0;
          const extra = item.badge ? badgeLabel(item.badge, count) : null;
          const Icon = item.icon;
          return (
            <li key={item.key} className="w-full">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={extra ? `${item.label}, ${extra}` : undefined}
                className={cn(
                  "relative flex transition-colors duration-fast",
                  // Rail: icon above label, 64 px tall.
                  "mx-auto h-16 w-16 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium",
                  // Sidebar: icon + label, 44 px tall.
                  "lg:mx-0 lg:h-11 lg:w-full lg:flex-row lg:justify-start lg:gap-3 lg:rounded lg:px-3 lg:text-sm",
                  active ? "bg-surface text-accent-text" : "text-text hover:bg-surface"
                )}
              >
                <Icon className={cn("h-[22px] w-[22px] shrink-0", !active && "text-text-muted")} aria-hidden="true" />
                <span className="lg:flex-1">{item.label}</span>
                {item.badge === "status-unseen" && count > 0 && <DotBadge className="absolute right-3 top-2.5 lg:static" />}
              </Link>
            </li>
          );
        })}
      </ul>

      {/* Laptop: Search and Notifications as rows under a divider. */}
      <div className="mt-4 hidden flex-col gap-1 border-t-hairline border-border pt-4 lg:flex">
        {SHOW_SEARCH && (
          <Link
          href="/search"
          aria-current={searchActive ? "page" : undefined}
          className={cn(
            "flex h-11 items-center gap-3 rounded px-3 text-sm font-medium transition-colors duration-fast",
            searchActive ? "bg-surface text-accent-text" : "text-text hover:bg-surface"
          )}
        >
          <Search className={cn("h-[22px] w-[22px]", !searchActive && "text-text-muted")} aria-hidden="true" />
          Search
          </Link>
        )}
        <NotificationBell variant="row" active={isActive(pathname, ["/notifications"])} />
      </div>

      <div className="mt-auto flex flex-col items-center gap-2 pt-4 lg:items-stretch lg:border-t-hairline lg:border-border lg:pt-3">
        {/* Tablet rail: Search (Beryl), the bell and the avatar at the bottom. */}
        {SHOW_SEARCH && (
          <Link
          href="/search"
          aria-label="Search"
          aria-current={searchActive ? "page" : undefined}
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-full transition-colors duration-fast hover:bg-surface lg:hidden",
            searchActive ? "text-accent-text" : "text-text-muted hover:text-text"
          )}
        >
          <Search className="h-[22px] w-[22px]" aria-hidden="true" />
          </Link>
        )}
        <div className="lg:hidden">
          <NotificationBell variant="rail" />
        </div>
        <div className="lg:hidden">
          <AccountMenu variant="rail" />
        </div>
        <div className="hidden lg:block">
          <AccountMenu variant="row" />
        </div>
      </div>
    </nav>
  );
}
