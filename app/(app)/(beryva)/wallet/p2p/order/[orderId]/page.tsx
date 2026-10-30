import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { OrderScreen } from "@/components/beryva/p2p/order-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "P2P order" };
export const dynamic = "force-dynamic";

/** Phase I-8: one P2P order: its timer, steps, chat and proof. */
export default async function P2pOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const { orderId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(orderId)) notFound();
  return <OrderScreen orderId={orderId} />;
}
