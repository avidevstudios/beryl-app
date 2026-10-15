import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { JoinGroupCard } from "@/components/group/join-group-card";

export const metadata: Metadata = {
  title: "Join group",
  description: "Join a group from an invite link.",
  robots: { index: false, follow: false },
};

/** Phase 12 — an invite link. Signed-out visitors sign in first and come back here (?next=). */
export default async function JoinGroupPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) redirect(`/login?next=${encodeURIComponent(`/join/${params.token}`)}`);

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-sm px-4 py-12">
        <JoinGroupCard token={params.token} />
      </main>
    </div>
  );
}
