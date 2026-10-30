import type { Metadata } from "next";
import { BeryvaWallet } from "@/components/beryva/beryva-wallet";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { APP_BRAND } from "@/lib/brand";
import { PoweredByBitKorra } from "@/components/beryva/powered-by-bitkorra";

export const metadata: Metadata = {
  title: "Wallet",
  description: "Your BitKorra wallet on test networks.",
};

// BERYVA_ENABLED is read on every request, not baked in at build time.
export const dynamic = "force-dynamic";

/** The money area (Beryva), shown as "Wallet" in the navigation. Phase I-3: open Beryva, link wallets, see test balances. */
export default function WalletPage() {
  // Phase S-1: on Beryl, the Wallet tab points to BitKorra, where the money area lives.
  if (APP_BRAND === "beryl") return <PoweredByBitKorra />;
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <BeryvaWallet walletConnectProjectId={process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null} />;
}
