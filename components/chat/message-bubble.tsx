import { Check, CheckCheck, Clock, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MessageView } from "@/types/api";

export type MessageStatus = "sent" | "pending" | "failed";

interface MessageBubbleProps {
  message: Pick<MessageView, "text" | "createdAt">;
  isMine: boolean;
  status: MessageStatus;
  /** Only meaningful for isMine messages — whether the other participant has read it. */
  isReadByOther?: boolean;
  /** Group chat only — the sender's display name, shown above a non-mine bubble. Omitted entirely in private chat (identity is implied by the chat itself). */
  senderName?: string;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function MessageBubble({ message, isMine, status, isReadByOther, senderName }: MessageBubbleProps) {
  return (
    <div className={cn("flex flex-col", isMine ? "items-end" : "items-start")}>
      {!isMine && senderName && <span className="mb-0.5 px-1 text-xs font-medium text-text-muted">{senderName}</span>}
      <div
        className={cn(
          "max-w-[75%] rounded-bubble px-3 py-2",
          isMine ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text",
          status === "failed" && "opacity-60"
        )}
      >
        <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[11px]",
            isMine ? "text-primary-foreground/70" : "text-text-muted"
          )}
        >
          <span>{formatTime(message.createdAt)}</span>
          {isMine && status === "pending" && <Clock className="h-3 w-3" aria-label="Sending" />}
          {isMine && status === "failed" && <AlertCircle className="h-3 w-3 text-error" aria-label="Failed to send" />}
          {isMine && status === "sent" && (isReadByOther ? (
            <CheckCheck className="h-3.5 w-3.5" aria-label="Read" />
          ) : (
            <Check className="h-3.5 w-3.5" aria-label="Sent" />
          ))}
        </div>
      </div>
    </div>
  );
}
