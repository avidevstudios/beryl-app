import type { ReactNode } from "react";
import { MoneyPauseBanner } from "@/components/beryva/money-pause-banner";

/** Phase A-1: every wallet page shows what Beryl has paused in the money area, if anything. */
export default function BeryvaLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MoneyPauseBanner />
      {children}
    </>
  );
}
