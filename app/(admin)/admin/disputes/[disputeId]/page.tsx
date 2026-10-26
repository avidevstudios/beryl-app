import type { Metadata } from "next";
import { AdminDisputePage } from "@/components/admin/disputes";

export const metadata: Metadata = { title: "Dispute" };

export default async function Page({ params }: { params: Promise<{ disputeId: string }> }) {
  const { disputeId } = await params;
  return <AdminDisputePage disputeId={disputeId} />;
}
