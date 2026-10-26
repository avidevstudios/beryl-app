import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { TradeScreen } from "@/components/beryva/naira/trade-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Buy or sell crypto" };
export const dynamic = "force-dynamic";

/** Phase I-7: buy and sell USDC and BTC with naira. `side` and `asset` pick the starting tab. */
export default async function TradePage({ searchParams }: { searchParams: Promise<{ side?: string; asset?: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  return <TradeScreen initialSide={q.side === "sell" ? "sell" : "buy"} initialAsset={String(q.asset ?? "").toUpperCase() === "BTC" ? "BTC" : "USDC"} />;
}
