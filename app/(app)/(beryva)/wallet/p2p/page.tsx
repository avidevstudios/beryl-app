import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { MarketScreen } from "@/components/beryva/p2p/market-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "P2P" };
export const dynamic = "force-dynamic";

/** Phase I-8: the P2P market and the person's orders. */
export default function P2pPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <MarketScreen />;
}
