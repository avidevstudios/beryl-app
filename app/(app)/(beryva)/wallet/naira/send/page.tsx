import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { SendNairaScreen } from "@/components/beryva/naira/send-naira-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Send naira" };
export const dynamic = "force-dynamic";

/** Phase I-7: send naira to a Beryva user or a bank account. `to=bank` opens the bank form. */
export default async function SendNairaPage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { to } = await searchParams;
  return <SendNairaScreen initialMode={to === "bank" ? "bank" : "user"} />;
}
