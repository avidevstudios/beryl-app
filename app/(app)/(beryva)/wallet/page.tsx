import type { Metadata } from "next";
import { BeryvaWallet } from "@/components/beryva/beryva-wallet";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = {
  title: "Wallet",
  description: "Your Beryva wallet on the Sepolia test network.",
};

// BERYVA_ENABLED is read on every request, not baked in at build time.
export const dynamic = "force-dynamic";

/** The money area (Beryva), shown as "Wallet" in the navigation. Phase I-3: open Beryva, link wallets, see test balances. */
export default function WalletPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <BeryvaWallet walletConnectProjectId={process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null} />;
}
