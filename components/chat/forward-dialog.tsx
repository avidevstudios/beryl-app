"use client";

import { useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useChats } from "@/hooks/use-chats";
import { useGroups } from "@/hooks/use-groups";
import { ApiError } from "@/lib/api-client";
import { MAX_FORWARD_TARGETS } from "@/lib/message-actions-config";
import type { ForwardTargetResult } from "@/types/api";

type Target = { kind: "chat" | "group"; id: string };

interface ForwardDialogProps {
  onForward: (targets: Target[]) => Promise<{ results: ForwardTargetResult[] }>;
  onClose: () => void;
}

const REASON_TEXT: Record<string, string> = {
  blocked: "you've blocked this person",
  blocked_by_target: "you can't message this person",
  not_friends: "you can't message this person",
  not_participant: "you're not in this chat",
  not_member: "you're not in this group",
  insufficient_role: "only admins can send there",
};

/**
 * Phase 10 — pick up to MAX_FORWARD_TARGETS chats/groups. Only targets
 * are sent; the server copies the message itself and re-checks
 * canMessage / canSendGroupMessage for each one.
 */
export function ForwardDialog({ onForward, onClose }: ForwardDialogProps) {
  const chats = useChats();
  const groups = useGroups();
  const [selected, setSelected] = useState<Target[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = useMemo(() => {
    const chatOptions = (chats.data?.pages ?? []).flatMap((p) => p.items).map((c) => ({
      key: `chat:${c.chatId}`,
      target: { kind: "chat" as const, id: c.chatId },
      name: c.otherUser.name,
      avatarUrl: c.otherUser.avatarUrl,
      disabled: !c.canMessage,
    }));
    const groupOptions = (groups.data?.pages ?? []).flatMap((p) => p.items).map((g) => ({
      key: `group:${g.groupId}`,
      target: { kind: "group" as const, id: g.groupId },
      name: g.name,
      avatarUrl: g.avatarUrl,
      disabled: false,
    }));
    return [...chatOptions, ...groupOptions];
  }, [chats.data, groups.data]);

  const nameByKey = useMemo(() => new Map(options.map((o) => [o.key, o.name])), [options]);
  const isSelected = (t: Target) => selected.some((s) => s.kind === t.kind && s.id === t.id);
  const toggle = (t: Target) =>
    setSelected((prev) =>
      isSelected(t) ? prev.filter((s) => !(s.kind === t.kind && s.id === t.id)) : prev.length >= MAX_FORWARD_TARGETS ? prev : [...prev, t]
    );

  const submit = async () => {
    setSending(true);
    setError(null);
    try {
      const { results } = await onForward(selected);
      const failed = results.filter((r) => !r.ok);
      if (failed.length === 0) {
        onClose();
        return;
      }
      setError(
        failed
          .map((r) => `${nameByKey.get(`${r.kind}:${r.id}`) ?? "One chat"}: ${(!r.ok && REASON_TEXT[r.reason]) || "not allowed"}`)
          .join(" · ")
      );
      setSelected(failed.map((r) => ({ kind: r.kind, id: r.id })));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't forward the message.");
    } finally {
      setSending(false);
    }
  };

  const loading = chats.isLoading || groups.isLoading;

  return (
    <Dialog
      title="Forward to…"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-text-muted">
            {selected.length}/{MAX_FORWARD_TARGETS} selected
          </span>
          <Button onClick={submit} disabled={selected.length === 0 || sending}>
            {sending ? <Spinner className="h-4 w-4" /> : "Forward"}
          </Button>
        </div>
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded border-hairline border-danger p-2 text-sm text-danger">
          {error}
        </p>
      )}
      {loading ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : options.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-muted">No chats or groups yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {options.map((o) => (
            <li key={o.key}>
              <label
                className={`flex items-center gap-3 rounded-lg p-2 ${o.disabled ? "opacity-50" : "cursor-pointer hover:bg-surface-elevated"}`}
              >
                <input
                  type="checkbox"
                  checked={isSelected(o.target)}
                  disabled={o.disabled || (!isSelected(o.target) && selected.length >= MAX_FORWARD_TARGETS)}
                  onChange={() => toggle(o.target)}
                  className="h-4 w-4 accent-primary"
                />
                <Avatar src={o.avatarUrl} name={o.name} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm text-text">{o.name}</span>
                {o.disabled && <span className="text-xs text-text-muted">Can't message</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
