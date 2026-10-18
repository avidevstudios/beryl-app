import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { ReceiptScreen } from "@/components/beryva/send/receipt-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Receipt" };
export const dynamic = "force-dynamic";

/** Phase I-5: one transaction's receipt and live status. */
export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ transferId: string }>; searchParams: Promise<{ sent?: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { transferId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(transferId)) notFound();
  const { sent } = await searchParams;
  return <ReceiptScreen transferId={transferId} justSent={sent === "1"} />;
}
