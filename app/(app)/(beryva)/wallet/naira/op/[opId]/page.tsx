import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { NairaOpScreen } from "@/components/beryva/naira/op-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Naira receipt" };
export const dynamic = "force-dynamic";

/** Phase I-7: one naira operation's status and receipt. */
export default async function NairaOpPage({ params, searchParams }: { params: Promise<{ opId: string }>; searchParams: Promise<{ done?: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { opId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(opId)) notFound();
  const { done } = await searchParams;
  return <NairaOpScreen opId={opId} justConfirmed={done === "1"} />;
}
