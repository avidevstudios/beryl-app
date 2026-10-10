"use client";

import { useState, type FormEvent } from "react";
import { Send, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAddVideoComment, useDeleteVideoComment, useVideoComments } from "@/hooks/use-videos";
import { formatRelativeTime } from "@/lib/notifications";
import { MAX_VIDEO_COMMENT_LENGTH } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";

/** Phase 13b — a video's flat comments: newest first, "Load more", add, and delete (author or video owner). */
export function VideoComments({ videoId }: { videoId: string }) {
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
      onSuccess: () => setText(""),
      onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't post your comment."),
    });
  };

  return (
    <section aria-label="Comments" className="flex max-h-full flex-col text-text">
      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-b border-border p-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_VIDEO_COMMENT_LENGTH}
          placeholder="Add a comment…"
          aria-label="Add a comment"
          className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1.5 text-sm"
        />
        <Button type="submit" size="icon" aria-label="Post comment" disabled={!text.trim() || add.isPending}>
          <Send className="h-4 w-4" aria-hidden="true" />
        </Button>
      </form>
      {error && (
        <p role="alert" className="px-3 py-1 text-xs text-error">
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {comments.isLoading && <Spinner className="h-5 w-5" />}
        {!comments.isLoading && items.length === 0 && <p className="p-2 text-sm text-text-muted">No comments yet.</p>}
        <ul>
          {items.map((c) => (
            <li key={c.commentId} className="flex items-start gap-2 py-1.5">
              <Avatar src={c.author.avatarUrl} name={c.author.name} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-text-muted">
                  <span className="font-medium text-text">{c.author.name}</span> · {formatRelativeTime(c.createdAt)}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">{c.text}</p>
              </div>
              {c.canDelete && (
                <button
                  type="button"
                  onClick={() => remove.mutate(c.commentId)}
                  aria-label={`Delete comment by ${c.author.name}`}
                  className="rounded p-1 text-text-muted hover:bg-surface-elevated"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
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
    </section>
  );
}
