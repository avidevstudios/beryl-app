import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { SendConfirm } from "@/components/beryva/keys/send-confirm";

export const metadata: Metadata = { title: "Confirm send" };

/** Phase I-5: the confirm key page. The Beryva lock is checked for this exact transaction, and the key worker signs it. */
export default async function ConfirmSendPage({ params }: { params: Promise<{ sendId: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  const { sendId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(sendId)) notFound();
  return (
    <KeyPageFrame title="Confirm and send">
      <SendConfirm userId={userId} sendId={sendId} />
    </KeyPageFrame>
  );
}
