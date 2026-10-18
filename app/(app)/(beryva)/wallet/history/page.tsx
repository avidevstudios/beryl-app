import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { HistoryScreen } from "@/components/beryva/send/history-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "History" };
export const dynamic = "force-dynamic";

/** Phase I-5: transaction history for all four assets. */
export default function HistoryPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <HistoryScreen />;
}
