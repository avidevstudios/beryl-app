import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { JoinGroupCard } from "@/components/group/join-group-card";

/** Phase 12 — an invite link. Signed-out visitors sign in first and come back here (?next=). */
export default async function JoinGroupPage({ params }: { params: { token: string } }) {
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
