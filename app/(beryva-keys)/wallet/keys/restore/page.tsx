import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { RestoreFlow } from "@/components/beryva/keys/restore-flow";

export const metadata: Metadata = { title: "Restore wallet" };

/** Phase I-4: a Beryva key page (stricter CSP, no app shell). */
export default async function Page() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  return (
    <KeyPageFrame title="Restore your wallet on this device">
      <RestoreFlow userId={userId} />
    </KeyPageFrame>
  );
}
