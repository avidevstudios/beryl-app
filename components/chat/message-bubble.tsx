import Image from "next/image";
import { Check, CheckCheck, Clock, AlertCircle, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/media-config";
import type { MessageView } from "@/types/api";
import type { AttachmentView } from "@/types/media";

export type MessageStatus = "sent" | "pending" | "failed";

interface MessageBubbleProps {
  /** attachments is optional so pending (optimistic) bubbles and Phase 5/6 callers can omit it. */
  message: Pick<MessageView, "text" | "createdAt"> & { attachments?: AttachmentView[] };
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
      return <audio src={attachment.url} controls preload="metadata" className="w-64 max-w-full" />;
    case "file":
      return (
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "flex items-center gap-2 rounded p-2 text-sm underline-offset-2 hover:underline",
            isMine ? "bg-primary-foreground/10" : "bg-background/60"
          )}
        >
          <FileText className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{attachment.fileName ?? "File"}</span>
          {attachment.sizeBytes !== null && <span className="shrink-0 text-xs opacity-70">{formatBytes(attachment.sizeBytes)}</span>}
        </a>
      );
  }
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
        {message.attachments && message.attachments.length > 0 && (
          <div className="mb-1 flex flex-col gap-1">
            {message.attachments.map((attachment, index) => (
              <AttachmentContent key={`${attachment.url}-${index}`} attachment={attachment} isMine={isMine} />
            ))}
          </div>
        )}
        {message.text && <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>}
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
