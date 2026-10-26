import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { NairaHome } from "@/components/beryva/naira/naira-home";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Naira" };
export const dynamic = "force-dynamic";

/** Phase I-7: the naira home: balance, account number, tier, deposits, activity and statements. */
export default function NairaPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <NairaHome />;
}
