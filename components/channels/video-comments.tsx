"use client";

import { useState, type FormEvent } from "react";
import { MessageCircle, Send, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useAddVideoComment, useDeleteVideoComment, useVideoComments } from "@/hooks/use-videos";
import { formatRelativeTime } from "@/lib/notifications";
import { MAX_VIDEO_COMMENT_LENGTH } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";

interface VideoCommentsProps {
  videoId: string;
  /** +1 after posting, -1 after deleting (the feed's comment count). */
  onCountChange?: (delta: number) => void;
}

/**
 * Phase 13b: a post's flat comments, newest first, "Load more", add, and
 * delete (author or post owner). Phase C-1 puts it in the feed's bottom
 * sheet, with the box at the bottom like a chat.
 */
export function VideoComments({ videoId, onCountChange }: VideoCommentsProps) {
  const comments = useVideoComments(videoId);
  const add = useAddVideoComment(videoId);
  const remove = useDeleteVideoComment(videoId);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const items = comments.data?.pages.flatMap((p) => p.items) ?? [];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    setError(null);
    add.mutate(value, {
      onSuccess: () => {
        setText("");
        onCountChange?.(1);
      },
      onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't post your comment. Try again."),
    });
  };

  return (
    <section aria-label="Comments" className="flex h-full min-h-0 flex-col text-text">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {comments.isLoading && (
          <div className="flex justify-center py-6">
            <Spinner className="h-5 w-5" />
          </div>
        )}
        {!comments.isLoading && items.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <MessageCircle className="h-6 w-6 text-text-muted" aria-hidden="true" />
            <p className="text-sm text-text-muted">No comments yet. Start the conversation.</p>
          </div>
        )}
        <ul className="flex flex-col gap-1">
          {items.map((c) => (
            <li key={c.commentId} className="flex items-start gap-3 py-2">
              <Avatar src={c.author.avatarUrl} name={c.author.name} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-text-muted">
                  <span className="font-medium text-text">{c.author.name}</span> · {formatRelativeTime(c.createdAt)}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">{c.text}</p>
              </div>
              {c.canDelete && (
                <IconButton
                  size="sm"
                  label={`Delete comment by ${c.author.name}`}
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => remove.mutate(c.commentId, { onSuccess: () => onCountChange?.(-1) })}
                />
              )}
            </li>
          ))}
        </ul>
        {comments.hasNextPage && (
          <Button variant="ghost" size="sm" onClick={() => void comments.fetchNextPage()} disabled={comments.isFetchingNextPage}>
            Load more
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="pt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t-hairline border-border pt-3">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_VIDEO_COMMENT_LENGTH}
          placeholder="Add a comment…"
          aria-label="Add a comment"
          className="rounded-full"
        />
        <IconButton
          type="submit"
          variant="primary"
          label="Post comment"
          icon={<Send className="h-5 w-5" aria-hidden="true" />}
          disabled={!text.trim() || add.isPending}
        />
      </form>
    </section>
  );
}
