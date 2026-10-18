import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { AddPasskeyFlow, PasskeyGateFlow } from "@/components/beryva/keys/fresh-check-flows";

export const metadata: Metadata = { title: "Add a passkey" };

/** Phase I-4: a Beryva key page (stricter CSP, no app shell). Phase I-5: `?mode=gate` lets a passkey without PRF confirm sends on this device. */
export default async function Page({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  const { mode } = await searchParams;
  if (mode === "gate") {
    return (
      <KeyPageFrame title="Confirm sends with a passkey">
        <PasskeyGateFlow userId={userId} />
      </KeyPageFrame>
    );
  }
  return (
    <KeyPageFrame title="Add a passkey">
      <AddPasskeyFlow userId={userId} />
    </KeyPageFrame>
  );
}
