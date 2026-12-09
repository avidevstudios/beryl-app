"use client";

import { ChevronLeft } from "lucide-react";
import { PaySheet } from "@/components/beryva/creator/pay-sheet";
import { MakePaidSheet } from "@/components/beryva/creator/make-paid-sheet";
import { Spinner } from "@/components/ui/spinner";
import { useCreatorOptions } from "@/hooks/beryva/use-creator";
import { ApiError } from "@/lib/api-client";
import type { CreatorAction, HandoffTargetType } from "@/lib/bitkorra-handoff";

/**
 * Phase S-1: BitKorra's page for a tip, an unlock or a new paid post that
 * started in Beryl. It opens the same sheets the money area uses; closing
 * goes back to Beryl when the link came from there, else to the creator
 * dashboard.
 */
export function CreatorActScreen({
  request,
  back,
}: {
  request: { action: CreatorAction; target: { type: HandoffTargetType; id: string } } | null;
  back: string | null;
}) {
  const leave = () => window.location.assign(back ?? "/wallet/creator");
  return (
    <div className="mx-auto flex max-w-[576px] flex-col gap-4 px-gutter py-6 lg:px-14">
      {back && (
        <a href={back} className="inline-flex min-h-tap items-center gap-1 self-start text-sm font-semibold text-accent-text hover:text-accent-hover">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back to Beryl
        </a>
      )}
      {!request ? (
        <p role="alert" className="text-text">
          This link isn&apos;t complete. Go back to the post and try again.
        </p>
      ) : request.action === "paid" ? (
        request.target.type === "profile" ? null : <MakePaidSheet postType={request.target.type} postId={request.target.id} onClose={leave} />
      ) : request.action === "tip" ? (
        <PaySheet target={request.target} mode="tip" onClose={leave} />
      ) : (
        <Unlock target={request.target} onClose={leave} />
      )}
    </div>
  );
}

function Unlock({ target, onClose }: { target: { type: HandoffTargetType; id: string }; onClose: () => void }) {
  const options = useCreatorOptions(target);
  if (options.isPending) return <Spinner className="h-6 w-6 self-center" />;
  const paid = options.data?.options.paid ?? null;
  if (!paid) {
    const message = options.error instanceof ApiError ? options.error.message : "This post isn't for sale.";
    return (
      <p role="alert" className="text-text">
        {message}
      </p>
    );
  }
  if (paid.unlocked) return <p className="text-text">You&apos;ve already unlocked this post. Go back to Beryl to see it.</p>;
  return <PaySheet target={target} mode="purchase" paid={paid} onClose={onClose} />;
}
