"use client";

import { useState } from "react";
import { Check, Copy, Link2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useGroupInvite, useCreateGroupInvite, useRevokeGroupInvite } from "@/hooks/use-group-invites";
import { ApiError } from "@/lib/api-client";
import type { GroupInviteStatus, InviteExpiry } from "@/types/api";

interface GroupInviteLinkProps {
  groupId: string;
  onError: (message: string) => void;
}

const EXPIRY_OPTIONS: { value: InviteExpiry; label: string }[] = [
  { value: "1d", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "never", label: "Never" },
];

const MAX_USES_OPTIONS: (number | null)[] = [null, 1, 5, 10, 25, 50, 100];

function describe(invite: GroupInviteStatus): string {
  const uses = invite.maxUses === null ? `${invite.useCount} used` : `${invite.useCount} of ${invite.maxUses} used`;
  const expiry = invite.expiresAt ? `expires ${new Date(invite.expiresAt).toLocaleString()}` : "never expires";
  return `${uses} · ${expiry}`;
}

/**
 * Phase 12 — "Invite via link" in group info (docs/design mockup-3).
 * Only a hash of the link is stored, so the link is shown right after it's
 * created or reset; afterwards only its settings and usage are.
 */
export function GroupInviteLink({ groupId, onError }: GroupInviteLinkProps) {
  const { data, isLoading } = useGroupInvite(groupId);
  const createMutation = useCreateGroupInvite(groupId);
  const revokeMutation = useRevokeGroupInvite(groupId);

  const [expiresIn, setExpiresIn] = useState<InviteExpiry>("7d");
  const [maxUses, setMaxUses] = useState<number | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (isLoading) return null;
  const invite = data?.invite;
  if (!invite || (!invite.canCreate && !invite.canManage)) return null;

  const active = invite.state === "active";
  const canGenerate = active ? invite.canManage : invite.canCreate;
  const fail = (fallback: string) => (err: unknown) => onError(err instanceof ApiError ? err.message : fallback);

  const generate = () => {
    createMutation.mutate(
      { expiresIn, maxUses },
      {
        onSuccess: (result) => {
          setLink(`${window.location.origin}/join/${result.token}`);
          setCopied(false);
        },
        onError: fail("Couldn't create the invite link."),
      }
    );
  };

  const revoke = () =>
    revokeMutation.mutate(undefined, {
      onSuccess: () => setLink(null),
      onError: fail("Couldn't revoke the invite link."),
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      onError("Couldn't copy. Select the link and copy it manually.");
    }
  };

  return (
    <section className="mt-6 rounded-xl border border-border p-4" aria-label="Invite via link">
      <h2 className="flex items-center gap-2 text-sm font-medium text-text">
        <Link2 className="h-4 w-4 text-text-muted" aria-hidden="true" /> Invite via link
      </h2>

      {active ? (
        <p className="mt-1 text-xs text-text-muted">Active link · {describe(invite)}</p>
      ) : (
        <p className="mt-1 text-xs text-text-muted">
          {invite.state === "expired" && "The last link expired. "}
          {invite.state === "used_up" && "The last link was used up. "}
          Anyone with a link can see the group&apos;s name, photo and member count, then ask to join.
        </p>
      )}

      {active && link && (
        <div className="mt-3 flex items-center gap-2">
          <input
            readOnly
            value={link}
            aria-label="Invite link"
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded border border-border bg-surface px-2 py-1.5 text-xs text-text"
          />
          <Button size="sm" variant="secondary" onClick={copy}>
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
      {active && !link && (
        <p className="mt-2 text-xs text-text-muted">
          For security the link is only shown when it&apos;s created.
          {invite.canManage ? " Reset it to get a new one (the old one stops working)." : ""}
        </p>
      )}

      {canGenerate && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Expires after
            <select
              value={expiresIn}
              onChange={(e) => setExpiresIn(e.target.value as InviteExpiry)}
              className="rounded border border-border bg-surface px-2 py-1.5 text-sm text-text"
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Max uses
            <select
              value={maxUses ?? ""}
              onChange={(e) => setMaxUses(e.target.value === "" ? null : Number(e.target.value))}
              className="rounded border border-border bg-surface px-2 py-1.5 text-sm text-text"
            >
              {MAX_USES_OPTIONS.map((n) => (
                <option key={n ?? "none"} value={n ?? ""}>
                  {n === null ? "No limit" : n}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" onClick={generate} disabled={createMutation.isPending}>
            {createMutation.isPending ? <Spinner /> : active ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {active ? "Reset link" : "Create link"}
          </Button>
          {active && invite.canManage && (
            <Button size="sm" variant="ghost" onClick={revoke} disabled={revokeMutation.isPending}>
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Revoke
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
