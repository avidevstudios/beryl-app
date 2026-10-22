import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { SwapScreen } from "@/components/beryva/swap/swap-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { swapContracts } from "@/lib/beryva/swap-config";

export const metadata: Metadata = { title: "Swap" };
export const dynamic = "force-dynamic";

/** Phase I-6: Beryva Swap (ETH and test USDC on Sepolia). `from` picks the side; `approval` follows a USDC approval back from its confirm page. */
export default async function SwapPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  const contracts = swapContracts();
  return (
    <SwapScreen
      initialFrom={String(q.from ?? "").toUpperCase() === "USDC" ? "USDC" : "ETH"}
      approvalId={q.approval && /^[0-9a-f]{24}$/i.test(q.approval) ? q.approval : null}
      deployed={contracts ? { router: contracts.router, pair: contracts.pair } : null}
      walletConnectProjectId={process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null}
    />
  );
}
