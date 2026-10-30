import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { SetupFlow } from "@/components/beryva/keys/setup-flow";

export const metadata: Metadata = { title: "Create wallet" };

/** Phase I-4: a Beryva key page (stricter CSP, no app shell). */
export default async function Page() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  return (
    <KeyPageFrame title="Create your BitKorra wallet">
      <SetupFlow userId={userId} />
    </KeyPageFrame>
  );
}
