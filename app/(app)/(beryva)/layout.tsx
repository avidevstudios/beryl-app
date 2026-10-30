import type { ReactNode } from "react";
import { MoneyPauseBanner } from "@/components/beryva/money-pause-banner";
import { APP_BRAND } from "@/lib/brand";

/** Phase A-1: every wallet page shows what is paused in the money area, if anything. Phase S-1: on BitKorra (Beryl only has the hand-off screen). */
export default function BeryvaLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {APP_BRAND === "bitkorra" && <MoneyPauseBanner />}
      {children}
    </>
  );
}
