import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { ReceiveScreen } from "@/components/beryva/receive-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { walletAsset } from "@/lib/beryva/networks";

export const metadata: Metadata = { title: "Receive" };
export const dynamic = "force-dynamic";

/** Phase I-4: receive ETH, USDC, SOL or BTC (test networks). */
export default async function ReceivePage({ params }: { params: Promise<{ asset: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { asset } = await params;
  const meta = walletAsset(asset.toUpperCase());
  if (!meta) notFound();
  return <ReceiveScreen assetKey={meta.key} />;
}
