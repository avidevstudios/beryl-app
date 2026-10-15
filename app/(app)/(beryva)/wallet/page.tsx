import type { Metadata } from "next";
import { WalletHolding } from "@/components/beryva/wallet-holding";

export const metadata: Metadata = {
  title: "Wallet",
  description: "Your Beryva wallet.",
};

/** The money area (Beryva), shown as "Wallet" in the navigation. Phase I-3 builds on this route. */
export default function WalletPage() {
  return <WalletHolding />;
}
