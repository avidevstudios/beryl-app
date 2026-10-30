import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { PaymentScreen } from "@/components/beryva/creator/payment-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Tip or purchase" };
export const dynamic = "force-dynamic";

/** Phase W-2: one tip or paid-post purchase: its steps, then its receipt. */
export default async function PaymentPage({ params }: { params: Promise<{ paymentId: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { paymentId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(paymentId)) notFound();
  return <PaymentScreen paymentId={paymentId} />;
}
