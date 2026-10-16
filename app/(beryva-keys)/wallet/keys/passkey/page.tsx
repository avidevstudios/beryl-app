import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { AddPasskeyFlow } from "@/components/beryva/keys/fresh-check-flows";

export const metadata: Metadata = { title: "Add a passkey" };

/** Phase I-4: a Beryva key page (stricter CSP, no app shell). */
export default async function Page() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  return (
    <KeyPageFrame title="Add a passkey">
      <AddPasskeyFlow userId={userId} />
    </KeyPageFrame>
  );
}
