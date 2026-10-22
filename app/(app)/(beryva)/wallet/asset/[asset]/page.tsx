import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { AssetScreen } from "@/components/beryva/prices/asset-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { walletAsset } from "@/lib/beryva/networks";

export const metadata: Metadata = { title: "Asset" };
export const dynamic = "force-dynamic";

/** Phase I-6: one asset: price and chart, your balance, Send, Receive, Swap, and its history. */
export default async function AssetPage({ params }: { params: Promise<{ asset: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { asset } = await params;
  const meta = walletAsset(asset.toUpperCase());
  if (!meta) notFound();
  return <AssetScreen asset={meta.key} />;
}
