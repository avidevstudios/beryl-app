import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { StartOverScreen } from "@/components/beryva/start-over-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Start over" };
export const dynamic = "force-dynamic";

/** Phase I-4: start over with a new wallet after a 72-hour wait (works while locked). */
export default function StartOverPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <StartOverScreen />;
}
