"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { useJoinCommunity, useLeaveCommunity } from "@/hooks/use-communities";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { CommunityItem } from "@/types/api";

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/**
 * Phase C-2: Join / Joined / Requested. Joining shows the rules first and
 * needs them accepted. Request-to-join communities send a request instead.
 * Leaving (or withdrawing a request) has a confirm step. The owner can't leave.
 */
export function JoinButton({
  community,
  size = "md",
  quiet = false,
  className,
}: {
  community: CommunityItem;
  size?: "sm" | "md";
  /** In lists: an outline button, so the screen keeps one orange button. */
  quiet?: boolean;
  className?: string;
}) {
  const [step, setStep] = useState<"rules" | "leave" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const join = useJoinCommunity(community.communityId);
  const leave = useLeaveCommunity(community.communityId);
  const { toast } = useToast();
  const { status, isOwner } = community.viewer;
  const close = () => {
    setStep(null);
    setError(null);
  };

  if (isOwner) return null;

  const button =
    status === "active" ? (
      <Button
        variant="secondary"
        size={size}
        onClick={() => setStep("leave")}
        className={cn("group", className)}
        aria-label={`Joined ${community.name}. Leave`}
      >
        <Check className="h-4 w-4" aria-hidden="true" /> Joined
      </Button>
    ) : status === "pending" ? (
      <Button
        variant="secondary"
        size={size}
        onClick={() => setStep("leave")}
        className={className}
        aria-label={`Request sent to ${community.name}. Withdraw`}
      >
        Requested
      </Button>
    ) : (
      <Button
        variant={quiet ? "secondary" : "primary"}
        size={size}
        onClick={() => setStep("rules")}
        className={className}
      >
        {community.joinType === "request" ? "Ask to join" : "Join"}
      </Button>
    );

  return (
    <>
      {button}
      {step === "rules" && (
        <Dialog
          title={`Join ${community.name}`}
          description={
            community.joinType === "request"
              ? "The moderators review requests. You'll get a notification when you're in."
              : "Agree to the community's rules to join."
          }
          onClose={close}
        >
          <div className="flex flex-col gap-4">
            {community.rules.length > 0 ? (
              <ol className="flex flex-col gap-3">
                {community.rules.map((rule, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-medium text-text">
                      {i + 1}
                    </span>
                    <div>
                      <p className="font-medium text-text">{rule.title}</p>
                      {rule.details && (
                        <p className="text-sm text-text-muted">
                          {rule.details}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-text-muted">
                This community has no rules of its own. Beryl&apos;s usual rules
                still apply.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                loading={join.isPending}
                loadingText="Joining…"
                onClick={() =>
                  join.mutate(undefined, {
                    onSuccess: (r) => {
                      close();
                      toast({
                        title:
                          r.status === "active"
                            ? `You joined ${community.name}`
                            : "Request sent",
                        tone: "success",
                      });
                    },
                    onError: (err) =>
                      setError(errorText(err, "Couldn't join. Try again.")),
                  })
                }
              >
                {community.joinType === "request"
                  ? "Agree and ask to join"
                  : "Agree and join"}
              </Button>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      {step === "leave" && (
        <ConfirmDialog
          title={
            status === "pending"
              ? "Withdraw your request?"
              : `Leave ${community.name}?`
          }
          description={
            status === "pending"
              ? undefined
              : community.joinType === "request"
                ? "To come back you'll need to ask again."
                : "You can join again any time."
          }
          confirmLabel={status === "pending" ? "Withdraw request" : "Leave"}
          pendingLabel={status === "pending" ? "Withdrawing…" : "Leaving…"}
          pending={leave.isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            leave.mutate(undefined, {
              onSuccess: close,
              onError: (err) =>
                setError(errorText(err, "That didn't work. Try again.")),
            })
          }
        />
      )}
    </>
  );
}
