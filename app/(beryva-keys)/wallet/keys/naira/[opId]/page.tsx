import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { isDemoVisitor } from "@/server/demo/realm";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { NairaConfirm } from "@/components/beryva/keys/naira-confirm";

export const metadata: Metadata = { title: "Confirm naira" };

/** Phase I-7: the naira key page. The Beryva lock is checked for this exact naira transfer, bank payout or buy. */
export default async function ConfirmNairaPage({ params }: { params: Promise<{ opId: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  // Phase DEMO: naira isn't part of the demo.
  if (await isDemoVisitor(userId)) redirect("/wallet");
  const { opId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(opId)) notFound();
  return (
    <KeyPageFrame title="Confirm with BitKorra lock">
      <NairaConfirm userId={userId} opId={opId} />
    </KeyPageFrame>
  );
}
