import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { isDemoVisitor } from "@/server/demo/realm";
import { DemoSendConfirm } from "@/components/demo/demo-send-confirm";

export const metadata: Metadata = { title: "Confirm" };
export const dynamic = "force-dynamic";

/** Phase DEMO: a demo account's confirm step. Everyone else confirms on the key page with their own lock. */
export default async function DemoConfirmPage({ params }: { params: Promise<{ sendId: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  const { sendId } = await params;
  if (!/^[0-9a-f]{24}$/i.test(sendId)) notFound();
  if (!(await isDemoVisitor(userId))) redirect(`/wallet/keys/send/${sendId}`);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-gutter py-6">
      <h1 className="font-display text-2xl font-medium text-text">Confirm</h1>
      <DemoSendConfirm sendId={sendId} />
    </div>
  );
}
