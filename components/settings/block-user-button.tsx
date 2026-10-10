"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBlockMutation } from "@/hooks/use-settings";

/**
 * Phase 14 — Block on someone's profile, with a confirm step. Blocking
 * hides each of you from the other (profiles, messages, calls, status,
 * channels, notifications) — so afterwards this profile is hidden from you
 * too, and you land on Settings → Blocked users, where you can unblock.
 */
export function BlockUserButton({ userId, name }: { userId: string; name: string }) {
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();
  const block = useBlockMutation(userId);

  if (!confirming) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        <Ban className="h-4 w-4" aria-hidden="true" /> Block
      </Button>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <p className="text-text">
        Block {name}? They won&apos;t be able to message or call you, see your profile, status or channel, and you won&apos;t see theirs.
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" onClick={() => block.mutate(true, { onSuccess: () => router.push("/settings/blocked") })} disabled={block.isPending}>
          {block.isPending ? "Blocking…" : "Block"}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={block.isPending}>
          Cancel
        </Button>
      </div>
      {block.isError && (
        <p className="text-error" role="alert">
          {block.error.message}
        </p>
      )}
    </div>
  );
}
