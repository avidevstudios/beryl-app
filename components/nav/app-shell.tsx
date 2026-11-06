"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { BottomTabBar, MobileTopBar } from "@/components/nav/mobile-nav";
import { SideNav } from "@/components/nav/side-nav";
import { isFocusedScreen, isImmersiveScreen } from "@/components/nav/nav-config";
import { cn } from "@/lib/utils";
import { APP_BRAND } from "@/lib/brand";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { DemoBanner } from "@/components/demo/demo-banner";

/**
 * Phase D-1: the signed-in app shell (DESIGN_SPEC.md section 7).
 * Phone (under 640 px): top bar and floating glass tab bar, both hidden on
 * focused screens (a chat, group info, settings sub-pages).
 * Tablet (640 to 1023 px): 88 px rail. Laptop (1024 px and up): 240 px sidebar.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const focused = isFocusedScreen(pathname);
  const immersive = isImmersiveScreen(pathname);

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only rounded bg-surface px-4 py-3 text-sm font-medium text-text focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast"
      >
        Skip to content
      </a>
      <SideNav />
      {!focused && !immersive && <MobileTopBar />}
      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "focus:outline-none sm:pl-rail lg:pl-sidebar",
          // Room for the floating tab bar: 68 px bar, 16 px gap, 16 px to spare.
          !focused && !immersive && "pb-[calc(100px+env(safe-area-inset-bottom))] sm:pb-0"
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
