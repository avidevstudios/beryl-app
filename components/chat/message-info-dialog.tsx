"use client";

import { CheckCheck, Check } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { useMessageInfo } from "@/hooks/use-message-actions";
import type { ReceiptPerson } from "@/types/api";

function formatWhen(iso: string | null, known: boolean): string {
  if (!known) return "Not yet";
  if (!iso) return "Yes";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function PeopleList({ people, empty }: { people: ReceiptPerson[]; empty: string }) {
  if (people.length === 0) return <p className="text-sm text-text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {people.map((p) => (
        <li key={p.userId} className="flex items-center gap-3">
          <Avatar src={p.avatarUrl} name={p.name} size="sm" />
          <span className="min-w-0 flex-1 truncate text-sm text-text">{p.name}</span>
          <span className="shrink-0 text-xs text-text-muted">{formatWhen(p.at, true)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Phase 10 — delivered/read times (private chat) or who read it (group), for your own message. */
export function MessageInfoDialog({ messageId, onClose }: { messageId: string; onClose: () => void }) {
  const { data, isLoading, error } = useMessageInfo(messageId);

  return (
    <Dialog title="Message info" onClose={onClose}>
      {isLoading ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : error || !data ? (
        <p role="alert" className="text-sm text-error">
          {error instanceof Error ? error.message : "Couldn't load message info."}
        </p>
      ) : data.kind === "chat" ? (
        <dl className="flex flex-col gap-3 text-sm">
          <div className="flex items-center justify-between">
            <dt className="flex items-center gap-2 text-text">
              <CheckCheck className="h-4 w-4 [stroke-width:2.75]" aria-hidden /> Read
            </dt>
            <dd className="text-text-muted">{formatWhen(data.readAt, data.read)}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="flex items-center gap-2 text-text">
              <CheckCheck className="h-4 w-4 text-text-muted" aria-hidden /> Delivered
            </dt>
            <dd className="text-text-muted">{formatWhen(data.deliveredAt, data.delivered)}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="flex items-center gap-2 text-text">
              <Check className="h-4 w-4 text-text-muted" aria-hidden /> Sent
            </dt>
            <dd className="text-text-muted">{formatWhen(data.sentAt, true)}</dd>
          </div>
        </dl>
      ) : (
        <div className="flex flex-col gap-4">
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-text">
              <CheckCheck className="h-4 w-4 [stroke-width:2.75]" aria-hidden /> Read by
            </h3>
            <PeopleList people={data.readBy} empty="No one yet" />
          </section>
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-text">
              <CheckCheck className="h-4 w-4 text-text-muted" aria-hidden /> Delivered to
            </h3>
            <PeopleList people={data.deliveredTo} empty="No one else" />
          </section>
        </div>
      )}
    </Dialog>
  );
}
