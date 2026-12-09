"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { BottomTabBar } from "@/components/nav/mobile-nav";
import { SideNav } from "@/components/nav/side-nav";
import { isFocusedScreen, isImmersiveScreen } from "@/components/nav/nav-config";
import { cn } from "@/lib/utils";
import { APP_BRAND } from "@/lib/brand";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { DemoBanner } from "@/components/demo/demo-banner";

/**
 * Phase UI: the signed-in app shell (docs/design/new-ui).
 * Under 1024 px: the floating tab bar, hidden on focused screens (a chat,
 * group info, settings sub-pages). Each page draws its own top bar.
 * 1024 px and up: the side menu on the left with the same items.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const focused = isFocusedScreen(pathname);
  const immersive = isImmersiveScreen(pathname);

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only rounded-full bg-surface px-4 py-3 text-sm font-semibold text-text focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast"
      >
        Skip to content
      </a>
      <SideNav />
      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "focus:outline-none lg:pl-sidebar",
          // Room for the floating tab bar: 68 px bar, 16 px gap, 16 px to spare.
          !focused && !immersive && "pb-[calc(100px+env(safe-area-inset-bottom))] lg:pb-0"
        )}
      >
        {APP_BRAND === "bitkorra" && <TestNetworkBanner />}
        {/* Phase DEMO: shown only to "Try the demo" accounts (not over a chat or a full-screen player, which fill the screen). */}
        {!focused && !immersive && <DemoBanner />}
        {children}
      </main>
      {!focused && <BottomTabBar />}
    </div>
  );
}
