"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import Image from "next/image";
import { Check, CheckCheck, Clock, AlertCircle, FileText, Ban, Forward } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/media-config";
import { describeReply, summarizeReactions, type DeliveryState } from "@/lib/message-actions";
import type { MessageView } from "@/types/api";
import type { AttachmentView } from "@/types/media";
import { STATUS_KIND_LABELS } from "@/lib/status-config";
import { VoiceNotePlayer } from "@/components/chat/voice-note-player";
import { PaymentBubble } from "@/components/beryva/payment-bubble";

export type MessageStatus = "sent" | "pending" | "failed";

interface MessageBubbleProps {
  /** Everything but text/createdAt is optional so pending (optimistic) bubbles and older callers can omit it. */
  message: Pick<MessageView, "text" | "createdAt"> &
    Partial<Pick<MessageView, "attachments" | "editedAt" | "isDeleted" | "isForwarded" | "replyTo" | "statusReply" | "reactions" | "payment">>;
  isMine: boolean;
  status: MessageStatus;
  /** Only meaningful for isMine messages — whether the other participant has read it. Superseded by deliveryState when given. */
  isReadByOther?: boolean;
  /** Phase 10 — sent ✓ / delivered ✓✓ / read ✓✓ (blue), for isMine messages with status "sent". */
  deliveryState?: DeliveryState;
  /** Group chat only — the sender's display name, shown above a non-mine bubble. Omitted entirely in private chat (identity is implied by the chat itself). */
  senderName?: string;
  /** Phase 10 — name shown in the reply quote ("You", the other person, a group member). */
  replySenderName?: string;
  onQuoteClick?: (messageId: string) => void;
  /** Phase 10 — resolves reactor ids to names for "who reacted". */
  reactionUserName?: (userId: string) => string;
  /** Phase 10 — briefly highlights the bubble (after jumping to it from a quote). */
  highlighted?: boolean;
  /** Phase 10 — rendered beside the bubble (the hover "more" button). */
  toolbar?: ReactNode;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Phase 7 — renders one persisted, server-verified attachment. Images go through next/image (res.cloudinary.com is allowed in next.config.js). */
function AttachmentContent({ attachment, isMine }: { attachment: AttachmentView; isMine: boolean }) {
  switch (attachment.type) {
    case "image": {
      const width = attachment.width ?? 320;
      const height = attachment.height ?? 240;
      return (
        <a href={attachment.url} target="_blank" rel="noopener noreferrer" className="block">
          <Image
            src={attachment.url}
            alt={attachment.fileName ?? "Photo"}
            width={width}
            height={height}
            sizes="(max-width: 768px) 75vw, 320px"
            className="h-auto max-h-80 w-auto max-w-full rounded"
          />
        </a>
      );
    }
    case "video":
      return (
        <video src={attachment.url} controls preload="metadata" className="max-h-80 max-w-full rounded">
          <track kind="captions" />
        </video>
      );
    case "audio":
      // Phase C-3: voice notes get their own player (waveform, speed); other audio files keep the browser's.
      return attachment.voiceNote ? (
        <VoiceNotePlayer url={attachment.url} durationSeconds={attachment.durationSeconds} waveform={attachment.waveform ?? null} isMine={isMine} />
      ) : (
        <audio src={attachment.url} controls preload="metadata" className="w-64 max-w-full" />
      );
    case "file":
      return (
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "flex items-center gap-2 rounded p-2 text-sm underline-offset-2 hover:underline",
            isMine ? "bg-on-accent/10" : "bg-bg"
          )}
        >
          <FileText className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{attachment.fileName ?? "File"}</span>
          {attachment.sizeBytes !== null && (
            <span className={cn("shrink-0 text-xs", isMine ? "text-bubble-sent-meta" : "text-text-muted")}>{formatBytes(attachment.sizeBytes)}</span>
          )}
        </a>
      );
  }
}

function DeliveryTicks({ status, state }: { status: MessageStatus; state: DeliveryState }) {
  if (status === "pending") return <Clock className="h-3 w-3" role="img" aria-label="Sending" />;
  if (status === "failed") return <AlertCircle className="h-3 w-3 text-error" role="img" aria-label="Failed to send" />;
  // Read: a bolder double check, so the state never depends on colour.
  if (state === "read") return <CheckCheck className="h-3.5 w-3.5 [stroke-width:2.75]" role="img" aria-label="Read" />;
  if (state === "delivered") return <CheckCheck className="h-3.5 w-3.5" role="img" aria-label="Delivered" />;
  return <Check className="h-3.5 w-3.5" role="img" aria-label="Sent" />;
}

/** Counts under the bubble; hover (title) or tap a count to see who reacted. */
function ReactionChips({
  reactions,
  isMine,
  userName,
}: {
  reactions: NonNullable<MessageView["reactions"]>;
  isMine: boolean;
  userName?: (userId: string) => string;
}) {
  const [openEmoji, setOpenEmoji] = useState<string | null>(null);
  const summary = summarizeReactions(reactions);
  if (summary.length === 0) return null;
  const names = (ids: string[]) => ids.map((id) => userName?.(id) ?? "Someone");

  return (
    <div className={cn("relative -mt-1 flex flex-wrap gap-1", isMine ? "justify-end" : "justify-start")}>
      {summary.map((r) => (
        <button
          key={r.emoji}
          type="button"
          title={names(r.userIds).join(", ")}
          aria-label={`${r.emoji} ${r.count}: ${names(r.userIds).join(", ")}`}
          aria-expanded={openEmoji === r.emoji}
          onClick={() => setOpenEmoji((current) => (current === r.emoji ? null : r.emoji))}
          className="flex items-center gap-1 rounded-full border border-border bg-surface px-1.5 py-0.5 text-xs text-text shadow-sm"
        >
          <span>{r.emoji}</span>
          {r.count > 1 && <span>{r.count}</span>}
        </button>
      ))}
      {openEmoji && (
        <div
          role="list"
          aria-label={`Reacted with ${openEmoji}`}
          className={cn(
            "absolute top-full z-10 mt-1 min-w-32 rounded-md border border-border bg-surface p-2 text-xs text-text shadow-lg",
            isMine ? "right-0" : "left-0"
          )}
        >
          {names(summary.find((r) => r.emoji === openEmoji)?.userIds ?? []).map((name, i) => (
            <p role="listitem" key={`${name}-${i}`} className="py-0.5">
              {openEmoji} {name}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Phase UI: a song shared from the composer's Song tile is a link to its page
 * on this site (/channels/song/<id>). Only those links become tappable; any
 * other text stays plain.
 */
const SONG_LINK = /(https?:\/\/[^\s/]+)?\/channels\/song\/([a-f0-9]{24})\b/g;
function withSongLinks(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(SONG_LINK)) {
    const origin = m[1];
    if (origin && typeof window !== "undefined" && origin !== window.location.origin) continue;
    parts.push(text.slice(last, m.index));
    parts.push(
      <Link key={m.index} href={`/channels/song/${m[2]}`} className="font-semibold text-accent-text underline underline-offset-2">
        Open the song
      </Link>
    );
    last = (m.index ?? 0) + m[0].length;
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(last));
  return parts;
}

export function MessageBubble({
  message,
  isMine,
  status,
  isReadByOther,
  deliveryState,
  senderName,
  replySenderName,
  onQuoteClick,
  reactionUserName,
  highlighted,
  toolbar,
}: MessageBubbleProps) {
  const state: DeliveryState = deliveryState ?? (isReadByOther ? "read" : "sent");

  if (message.isDeleted) {
    return (
      <div className={cn("flex flex-col", isMine ? "items-end" : "items-start")}>
        {!isMine && senderName && <span className="mb-0.5 px-1 text-xs font-medium text-text-muted">{senderName}</span>}
        <div className={cn("flex max-w-[85%] items-center gap-1", isMine && "flex-row-reverse")}>
          <div className="flex min-w-0 items-center gap-2 rounded-bubble border border-border px-3 py-2 text-sm italic text-text-muted">
            <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{isMine ? "You deleted this message" : "This message was deleted"}</span>
            <span className="text-xs not-italic">{formatTime(message.createdAt)}</span>
          </div>
          {toolbar}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col", isMine ? "items-end" : "items-start")}>
      {!isMine && senderName && <span className="mb-0.5 px-1 text-xs font-medium text-text-muted">{senderName}</span>}
      <div className={cn("flex max-w-[85%] items-center gap-1", isMine && "flex-row-reverse")}>
        <div
          className={cn(
            // Phase UI: the Chat design. Mine on deep teal, theirs a card with a 1 px line; a payment is its own teal-edged card.
            "min-w-0 rounded-bubble px-3.5 py-2.5 text-text transition-shadow",
            message.payment
              ? "w-[240px] max-w-full border border-accent/35 bg-surface"
              : isMine
                ? "rounded-br-tail bg-bubble-sent"
                : "rounded-bl-tail border border-border bg-surface",
            status === "failed" && "opacity-60",
            highlighted && "ring-2 ring-text ring-offset-2 ring-offset-bg"
          )}
        >
          {message.isForwarded && (
            <p className={cn("mb-1 flex items-center gap-1 text-xs italic", isMine ? "text-bubble-sent-meta" : "text-text-muted")}>
              <Forward className="h-3 w-3" aria-hidden />
              Forwarded
            </p>
          )}
          {message.replyTo && (
            <button
              type="button"
              onClick={() => message.replyTo && onQuoteClick?.(message.replyTo.messageId)}
              disabled={message.replyTo.isDeleted || !onQuoteClick}
              className={cn(
                "mb-1 block w-full rounded border-l-4 px-2 py-1 text-left text-xs",
                isMine ? "border-bubble-sent-meta/60 bg-bg/30" : "border-accent-text bg-bg"
              )}
            >
              {!message.replyTo.isDeleted && replySenderName && <span className="block font-medium">{replySenderName}</span>}
              <span className={cn("block truncate", message.replyTo.isDeleted && "italic opacity-80")}>
                {describeReply(message.replyTo)}
              </span>
            </button>
          )}
          {message.statusReply && (
            // Phase 13a — a reply to a status: its quote, or a note once it expired or was deleted.
            <div
              data-testid="status-quote"
              className={cn(
                "mb-1 rounded border-l-4 px-2 py-1 text-xs",
                isMine ? "border-bubble-sent-meta/60 bg-bg/30" : "border-accent-text bg-bg"
              )}
            >
              <span className="block font-medium">Status</span>
              <span className={cn("block truncate", !message.statusReply.available && "italic opacity-80")}>
                {message.statusReply.available
                  ? message.statusReply.snippet ?? STATUS_KIND_LABELS[message.statusReply.kind]
                  : "Status no longer available"}
              </span>
            </div>
          )}
          {message.attachments && message.attachments.length > 0 && (
            <div className="mb-1 flex flex-col gap-1">
              {message.attachments.map((attachment, index) => (
                <AttachmentContent key={`${attachment.url}-${index}`} attachment={attachment} isMine={isMine} />
              ))}
            </div>
          )}
          {/* Phase I-5: a BitKorra payment shows as its own card instead of its text. */}
          {message.payment ? (
            <PaymentBubble payment={message.payment} isMine={isMine} />
          ) : (
            message.text && <p className="whitespace-pre-wrap break-words text-sm leading-[1.45]">{withSongLinks(message.text)}</p>
          )}
          <div
            className={cn(
              "mt-1 flex items-center justify-end gap-1 text-[10px]",
              isMine && !message.payment ? "text-bubble-sent-meta" : "text-text-muted"
            )}
          >
            {message.editedAt && <span>(edited)</span>}
            <span>{formatTime(message.createdAt)}</span>
            {isMine && <DeliveryTicks status={status} state={state} />}
          </div>
        </div>
        {toolbar}
      </div>
      {message.reactions && message.reactions.length > 0 && (
        <ReactionChips reactions={message.reactions} isMine={isMine} userName={reactionUserName} />
      )}
    </div>
  );
}
