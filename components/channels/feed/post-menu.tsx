"use client";

import { useState, type FormEvent } from "react";
import { EyeOff, Flag, Lock, Pencil, Trash2 } from "lucide-react";
import { MakePaidSheet } from "@/components/beryva/creator/make-paid-sheet";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import {
  useDeleteVideo,
  useHideVideo,
  useReportVideo,
  useUpdateVideoCaption,
} from "@/hooks/use-videos";
import {
  MAX_REPORT_DETAILS_LENGTH,
  MAX_VIDEO_CAPTION_LENGTH,
  REPORT_REASONS,
} from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { VideoPost } from "@/types/api";

interface PostMenuProps {
  post: VideoPost;
  caption: string | null;
  onClose: () => void;
  onCaptionSaved: (caption: string | null) => void;
  /** The post leaves the feed (deleted, "Not interested" or reported). */
  onRemoved: () => void;
}

type View = "menu" | "report" | "edit" | "delete" | "paid";

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/**
 * Phase C-1: the "..." options for a post. Someone else's: Not interested,
 * Report. Your own: Edit caption, Delete (with a confirm step).
 */
export function PostMenu({
  post,
  caption,
  onClose,
  onCaptionSaved,
  onRemoved,
}: PostMenuProps) {
  const [view, setView] = useState<View>("menu");
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();
  const hide = useHideVideo();
  const report = useReportVideo();
  const remove = useDeleteVideo();
  const update = useUpdateVideoCaption();
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [draft, setDraft] = useState(caption ?? "");

  const notInterested = () =>
    hide.mutate(post.videoId, {
      onSuccess: () => {
        toast({ title: "Hidden from your Explore", tone: "success" });
        onRemoved();
      },
      onError: (err) =>
        setError(errorText(err, "Couldn't hide this post. Try again.")),
    });

  const sendReport = (e: FormEvent) => {
    e.preventDefault();
    if (!reason) {
      setError("Choose a reason.");
      return;
    }
    setError(null);
    report.mutate(
      { videoId: post.videoId, reason, details: details.trim() || undefined },
      {
        onSuccess: () => {
          toast({
            title: "Report sent",
            description: "We'll review it. You won't see this post in Explore.",
            tone: "success",
          });
          onRemoved();
        },
        onError: (err) =>
          setError(errorText(err, "Couldn't send the report. Try again.")),
      },
    );
  };

  const saveCaption = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    update.mutate(
      { videoId: post.videoId, caption: draft },
      {
        onSuccess: () => {
          onCaptionSaved(draft.trim() || null);
          toast({ title: "Caption saved", tone: "success" });
          onClose();
        },
        onError: (err) =>
          setError(errorText(err, "Couldn't save the caption. Try again.")),
      },
    );
  };

  const deletePost = () =>
    remove.mutate(post.videoId, {
      onSuccess: () => {
        toast({ title: "Post deleted", tone: "success" });
        onRemoved();
      },
      onError: (err) =>
        setError(errorText(err, "Couldn't delete the post. Try again.")),
    });

  const errorLine = error && (
    <p role="alert" className="text-sm text-danger">
      {error}
    </p>
  );

  let body;
  if (view === "report") {
    body = (
      <form onSubmit={sendReport} className="flex flex-col gap-3">
        <fieldset className="flex flex-col">
          <legend className="mb-1 text-sm font-medium text-text">
            Why are you reporting it?
          </legend>
          {REPORT_REASONS.map((r) => (
            <label
              key={r.value}
              className="flex min-h-tap cursor-pointer items-center gap-3 rounded px-1 text-sm text-text hover:bg-surface-raised"
            >
              <input
                type="radio"
                name="reason"
                value={r.value}
                checked={reason === r.value}
                onChange={() => setReason(r.value)}
                className="h-4 w-4 accent-primary"
              />
              {r.label}
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
          More details (optional)
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            maxLength={MAX_REPORT_DETAILS_LENGTH}
            rows={3}
            className="rounded border-hairline border-border-control bg-surface px-3 py-2 text-base font-normal text-text placeholder:text-text-muted sm:text-sm"
          />
        </label>
        {errorLine}
        <div className="flex gap-2">
          <Button
            type="submit"
            loading={report.isPending}
            loadingText="Sending…"
          >
            Send report
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    );
  } else if (view === "edit") {
    body = (
      <form onSubmit={saveCaption} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
          Caption
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_VIDEO_CAPTION_LENGTH}
            rows={4}
            autoFocus
            className="rounded border-hairline border-border-control bg-surface px-3 py-2 text-base font-normal text-text sm:text-sm"
          />
        </label>
        <p className="text-xs text-text-muted">
          {draft.length}/{MAX_VIDEO_CAPTION_LENGTH}
        </p>
        {errorLine}
        <div className="flex gap-2">
          <Button
            type="submit"
            loading={update.isPending}
            loadingText="Saving…"
          >
            Save caption
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    );
  } else if (view === "delete") {
    body = (
      <div className="flex flex-col gap-3">
        {errorLine}
        <div className="flex gap-2">
          <Button
            variant="destructive"
            onClick={deletePost}
            loading={remove.isPending}
            loadingText="Deleting…"
          >
            Delete post
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  const option =
    "flex min-h-tap w-full items-center gap-3 rounded px-2 text-left text-base text-text hover:bg-surface-raised disabled:opacity-50";
  // Phase W-2: its own sheet (a money screen: solid surfaces, its own steps).
  if (view === "paid") return <MakePaidSheet postType="channel_post" postId={post.videoId} onClose={onClose} />;
  if (view === "menu") {
    body = (
      <div className="flex flex-col gap-1">
        {post.isMine ? (
          <>
            <button
              type="button"
              className={option}
              onClick={() => setView("edit")}
            >
              <Pencil className="h-5 w-5 text-text-muted" aria-hidden="true" />{" "}
              Edit caption
            </button>
            {(!post.paid || post.paid.status === "failed") && (
              <button type="button" className={option} onClick={() => setView("paid")}>
                <Lock className="h-5 w-5 text-text-muted" aria-hidden="true" /> Make this a paid post
              </button>
            )}
            <button
              type="button"
              className={cn(option, "text-danger")}
              onClick={() => setView("delete")}
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" /> Delete post
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={option}
              onClick={notInterested}
              disabled={hide.isPending}
            >
              <EyeOff className="h-5 w-5 text-text-muted" aria-hidden="true" />{" "}
              Not interested
            </button>
            <button
              type="button"
              className={cn(option, "text-danger")}
              onClick={() => setView("report")}
            >
              <Flag className="h-5 w-5" aria-hidden="true" /> Report
            </button>
          </>
        )}
        {errorLine}
      </div>
    );
  }

  // One dialog for every step, so closing it returns focus to the "..." button.
  const titles: Record<Exclude<View, "paid">, string> = {
    menu: "More options",
    report: "Report this post",
    edit: "Edit caption",
    delete: "Delete this post?",
  };
  const descriptions: Partial<Record<View, string>> = {
    report: "Reports are private. We review every one.",
    delete: "Its likes, comments and views go too. This can't be undone.",
  };
  return (
    <Dialog
      title={titles[view as Exclude<View, "paid">]}
      description={descriptions[view]}
      role={view === "delete" ? "alertdialog" : "dialog"}
      onClose={onClose}
    >
      {body}
    </Dialog>
  );
}
