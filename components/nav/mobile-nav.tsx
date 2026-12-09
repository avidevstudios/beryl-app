"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MAIN_NAV, activeNavKey } from "@/components/nav/nav-config";
import { badgeLabel, useNavBadges } from "@/components/nav/nav-badges";
import { DotBadge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Phase UI: the floating tab bar under 1024 px (docs/design/new-ui/README.md):
 * 68 px tall, 14 px from the sides and 16 px from the bottom, card colour,
 * radius 26. Icon and label always; the active tab gets an accent-soft pill
 * with a teal icon and white text.
 */
export function BottomTabBar() {
  const pathname = usePathname() ?? "";
  const badges = useNavBadges();
  const activeKey = activeNavKey(pathname);

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-[14px] bottom-[calc(16px+env(safe-area-inset-bottom))] z-nav mx-auto h-tab-bar max-w-[560px] rounded-bar border border-line/[0.14] bg-surface lg:hidden"
    >
      <ul className="grid h-full items-center px-1" style={{ gridTemplateColumns: `repeat(${MAIN_NAV.length}, minmax(0, 1fr))` }}>
        {MAIN_NAV.map((item) => {
          const active = activeKey === item.key;
          const count = item.badge ? badges[item.badge] : 0;
          const extra = item.badge ? badgeLabel(item.badge, count) : null;
          const Icon = item.icon;
          return (
            <li key={item.key} className="flex justify-center">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={extra ? `${item.label}, ${extra}` : undefined}
                className={cn(
                  "flex min-h-[52px] min-w-[56px] flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-2 text-[11px] font-medium transition-colors duration-fast",
                  active ? "bg-accent/14 text-text" : "text-text-muted hover:text-text"
                )}
              >
                <span className="relative">
                  <Icon className={cn("h-5 w-5", active && "text-accent")} aria-hidden="true" />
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
