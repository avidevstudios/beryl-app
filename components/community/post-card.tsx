"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  Bookmark,
  Flag,
  Heart,
  Lock,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  Repeat2,
  Share,
  ShieldX,
  Trash2,
  UserX,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Menu, type MenuEntry } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { RichText } from "@/components/community/rich-text";
import { PostMedia } from "@/components/community/post-media";
import { PostComposer } from "@/components/community/post-composer";
import { ShareLinkSheet } from "@/components/share/share-link-sheet";
import {
  useBanMember,
  useDeleteCommunityPost,
  usePinPost,
  usePostToggle,
  useRemoveCommunityPost,
  useReportCommunityPost,
} from "@/hooks/use-communities";
import { useBlockMutation } from "@/hooks/use-settings";
import {
  formatCompactCount,
  MAX_REPORT_DETAILS_LENGTH,
  REPORT_REASONS,
} from "@/lib/channel-config";
import { formatRelativeTime } from "@/lib/notifications";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { CommunityPostItem } from "@/types/api";
import { TipButton } from "@/components/beryva/creator/tip-button";
import { LockedOverlay, OwnPaidBadge } from "@/components/beryva/creator/locked-overlay";
import { MakePaidSheet } from "@/components/beryva/creator/make-paid-sheet";
import { IpfsLine } from "@/components/ipfs-line";

export function postHref(
  post: Pick<CommunityPostItem, "postId" | "community">,
) {
  return `/channels/c/${post.community.slug}/post/${post.postId}`;
}

type Dialogs =
  | "reply"
  | "share"
  | "delete"
  | "remove"
  | "report"
  | "block"
  | "ban"
  | "paid"
  | null;

interface PostCardProps {
  post: CommunityPostItem;
  /** Show the community's name above the post (home feed and bookmarks). */
  showCommunity?: boolean;
  /** The post on its own page: larger text, full date, no link to itself. */
  focused?: boolean;
  /** Thread replies: indent and a thread line. */
  depth?: number;
}

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/**
 * Phase C-2: one post, like X. Avatar, name, @username and time; who
 * reposted it or that it's pinned; the text with links and mentions; photos
 * or a video; then Reply, Repost, Like (with counts), Share and Bookmark.
 * The "..." menu has Delete for your own posts, Report and Block for other
 * people's, and Remove, Pin and Ban for moderators.
 */
export function PostCard({
  post,
  showCommunity = false,
  focused = false,
  depth = 0,
}: PostCardProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState({
    liked: post.likedByMe,
    likeCount: post.likeCount,
    reposted: post.repostedByMe,
    repostCount: post.repostCount,
    bookmarked: post.bookmarkedByMe,
  });
  const like = usePostToggle("like");
  const repost = usePostToggle("repost");
  const bookmark = usePostToggle("bookmark");
  const remove = useRemoveCommunityPost();
  const del = useDeleteCommunityPost();
  const pin = usePinPost(post.community.communityId);
  const ban = useBanMember(post.community.communityId);
  const block = useBlockMutation(post.author.userId);
  const href = postHref(post);
  const name = post.author.name;
  const close = () => {
    setDialog(null);
    setError(null);
  };

  if (post.deleted) {
    return (
      <article
        className="border-b-hairline border-border px-gutter py-3"
        style={indent(depth)}
      >
        <p className="rounded-card border-hairline border-border bg-surface px-3 py-2 text-sm text-text-muted">
          {post.deleted === "moderator" && post.author.name === "Hidden"
            ? "You can't see this post."
            : post.deleted === "moderator"
              ? "This post was removed by a moderator."
              : "This post was deleted."}
        </p>
      </article>
    );
  }

  const toggle = (kind: "like" | "repost" | "bookmark") => {
    const before = { ...state };
    const on =
      kind === "like"
        ? !state.liked
        : kind === "repost"
          ? !state.reposted
          : !state.bookmarked;
    if (kind === "like")
      setState((s) => ({
        ...s,
        liked: on,
        likeCount: Math.max(0, s.likeCount + (on ? 1 : -1)),
      }));
    if (kind === "repost")
      setState((s) => ({
        ...s,
        reposted: on,
        repostCount: Math.max(0, s.repostCount + (on ? 1 : -1)),
      }));
    if (kind === "bookmark") setState((s) => ({ ...s, bookmarked: on }));
    const mutation =
      kind === "like" ? like : kind === "repost" ? repost : bookmark;
    mutation.mutate(
      { postId: post.postId, on },
      {
        onSuccess: (r) => {
          if (r.likeCount !== undefined)
            setState((s) => ({ ...s, likeCount: r.likeCount! }));
          if (r.repostCount !== undefined)
            setState((s) => ({ ...s, repostCount: r.repostCount! }));
          if (kind === "bookmark")
            toast({
              title: on
                ? "Added to your bookmarks"
                : "Removed from your bookmarks",
              tone: "success",
            });
        },
        onError: (err) => {
          setState(before);
          toast({
            title: errorText(err, "That didn't work. Try again."),
            tone: "error",
          });
        },
      },
    );
  };

  const menu: MenuEntry[] = [];
  // Phase W-2: a post with photos or a video can become a paid post.
  if (post.isMine && (!post.paid || post.paid.status === "failed") && post.media && !post.deleted)
    menu.push({
      label: "Make this a paid post",
      icon: <Lock className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("paid"),
    });
  if (post.isMine)
    menu.push({
      label: "Delete post",
      tone: "danger",
      icon: <Trash2 className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("delete"),
    });
  if (!post.isMine && post.canInteract)
    menu.push({
      label: "Report post",
      icon: <Flag className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("report"),
    });
  if (post.canModerate) {
    if (!post.parentId) {
      menu.push(
        post.isPinned
          ? {
              label: "Unpin from the top",
              icon: <PinOff className="h-5 w-5" aria-hidden="true" />,
              onSelect: () =>
                pin.mutate(null, {
                  onSuccess: () =>
                    toast({ title: "Unpinned", tone: "success" }),
                }),
            }
          : {
              label: "Pin to the top",
              icon: <Pin className="h-5 w-5" aria-hidden="true" />,
              onSelect: () =>
                pin.mutate(post.postId, {
                  onSuccess: () =>
                    toast({ title: "Pinned to the top", tone: "success" }),
                }),
            },
      );
    }
    menu.push({
      label: "Remove post",
      tone: "danger",
      icon: <ShieldX className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("remove"),
    });
    menu.push({
      label: `Ban @${post.author.username}`,
      tone: "danger",
      icon: <Ban className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("ban"),
    });
  }
  if (!post.isMine)
    menu.push({
      label: `Block @${post.author.username}`,
      icon: <UserX className="h-5 w-5" aria-hidden="true" />,
      onSelect: () => setDialog("block"),
    });

  const time = focused
    ? new Date(post.createdAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : formatRelativeTime(post.createdAt);

  return (
    <article
      aria-label={`Post by ${name}`}
      className={cn(
        "relative border-b-hairline border-border px-gutter pb-1 pt-3",
        !focused && "transition-colors duration-fast hover:bg-surface/50",
      )}
      style={indent(depth)}
    >
      {depth > 0 && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 top-0 w-px bg-border"
          style={{ left: `calc(20px + var(--indent) - 12px)` }}
        />
      )}
      {(post.repostedBy || post.isPinned || showCommunity) && (
        <p className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[52px] text-xs font-medium text-text-muted">
          {post.isPinned && (
            <span className="inline-flex items-center gap-1">
              <Pin className="h-3.5 w-3.5" aria-hidden="true" /> Pinned
            </span>
          )}
          {post.repostedBy && (
            <span className="inline-flex items-center gap-1">
              <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />{" "}
              {post.repostedBy.name} reposted
            </span>
          )}
          {showCommunity && (
            <Link
              href={`/channels/c/${post.community.slug}`}
              className="hover:underline"
            >
              {post.community.name}
            </Link>
          )}
        </p>
      )}
      <div className="flex gap-3">
        <Link
          href={post.author.userId ? `/u/${post.author.userId}` : "#"}
          className="h-10 shrink-0 self-start rounded-full"
          aria-label={`${name}'s profile`}
        >
          <Avatar src={post.author.avatarUrl} name={name} size="md" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1">
            <p className="min-w-0 flex-1 truncate text-sm">
              <span className="font-medium text-text">{name}</span>{" "}
              <span className="text-text-muted">
                @{post.author.username}
                {focused ? null : " · "}
                {focused ? null : (
                  <Link href={href} className="hover:underline">
                    <time dateTime={post.createdAt}>{time}</time>
                  </Link>
                )}
              </span>
            </p>
            {menu.length > 0 && (
              <Menu
                label="Post options"
                entries={menu}
                sheetOnMobile
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    aria-label={`More options for ${name}'s post`}
                    className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-full text-text-muted hover:bg-surface-raised hover:text-text"
                  >
                    <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              />
            )}
          </div>
          {post.replyingTo && (
            <p className="text-sm text-text-muted">
              Replying to{" "}
              <span className="text-accent-text">
                @{post.replyingTo.username}
              </span>
            </p>
          )}
          {post.text &&
            (focused ? (
              <RichText
                text={post.text}
                mentions={post.mentions}
                className="mt-1 text-lg text-text"
              />
            ) : (
              <div
                className="cursor-pointer"
                onClick={(e) => {
                  // Open the post, unless the click was on a link inside the text.
                  if (!(e.target as HTMLElement).closest("a"))
                    router.push(href);
                }}
              >
                <RichText
                  text={post.text}
                  mentions={post.mentions}
                  className="mt-0.5 text-base text-text"
                />
              </div>
            ))}
          {post.media &&
            (post.paid && !post.paid.unlocked ? (
              // Phase W-2: only the blurred preview, with "Unlock for X" over it.
              <div className="relative mt-2 overflow-hidden rounded-card">
                <PostMedia media={post.media} authorName={name} />
                <LockedOverlay
                  paid={post.paid}
                  target={{ type: "community_post", id: post.postId }}
                  className="mt-2 rounded-card"
                />
              </div>
            ) : (
              <PostMedia media={post.media} authorName={name} />
            ))}
          {post.paid && <OwnPaidBadge paid={post.paid} className="mt-1" />}
          {!post.deleted && <IpfsLine ipfs={post.ipfs} paid={post.paid} />}
          {focused && (
            <p className="mt-3 border-b-hairline border-border pb-3 text-sm text-text-muted">
              <time dateTime={post.createdAt}>{time}</time>
            </p>
          )}

          {/* The action bar, like X. */}
          <div className="-ml-2.5 mt-1 flex max-w-md items-center justify-between text-text-muted">
            <ActionButton
              label={`Reply, ${post.replyCount} replies`}
              count={post.replyCount}
              disabled={!post.canInteract}
              onClick={() => setDialog("reply")}
              icon={<MessageCircle className="h-5 w-5" aria-hidden="true" />}
            />
            <ActionButton
              label={
                state.reposted
                  ? `Undo repost, ${state.repostCount} reposts`
                  : `Repost, ${state.repostCount} reposts`
              }
              count={state.repostCount}
              pressed={state.reposted}
              disabled={!post.canInteract}
              onClick={() => toggle("repost")}
              tone="success"
              icon={<Repeat2 className="h-5 w-5" aria-hidden="true" />}
            />
            <ActionButton
              label={
                state.liked
                  ? `Unlike, ${state.likeCount} likes`
                  : `Like, ${state.likeCount} likes`
              }
              count={state.likeCount}
              pressed={state.liked}
              disabled={!post.canInteract}
              onClick={() => toggle("like")}
              tone="accent"
              icon={
                <Heart
                  className={cn(
                    "h-5 w-5",
                    state.liked && "fill-accent text-accent-text",
                  )}
                  aria-hidden="true"
                />
              }
            />
            {/* Phase W-2: tip the author, straight to their wallet. */}
            {!post.isMine && !post.deleted && (
              <TipButton
                target={{ type: "community_post", id: post.postId }}
                name={name}
              />
            )}
            <ActionButton
              label="Share"
              onClick={() => setDialog("share")}
              icon={<Share className="h-5 w-5" aria-hidden="true" />}
            />
            <ActionButton
              label={state.bookmarked ? "Remove bookmark" : "Bookmark"}
              pressed={state.bookmarked}
              onClick={() => toggle("bookmark")}
              tone="accent"
              icon={
                <Bookmark
                  className={cn(
                    "h-5 w-5",
                    state.bookmarked && "fill-accent text-accent-text",
                  )}
                  aria-hidden="true"
                />
              }
            />
          </div>
        </div>
      </div>

      {dialog === "reply" && (
        <PostComposer
          communityId={post.community.communityId}
          communityName={post.community.name}
          replyTo={{
            postId: post.postId,
            username: post.author.username,
            text: post.text,
          }}
          onClose={close}
        />
      )}
      {dialog === "paid" && (
        <MakePaidSheet
          postType="community_post"
          postId={post.postId}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "share" && (
        <ShareLinkSheet
          url={`${typeof window !== "undefined" ? window.location.origin : ""}${href}`}
          title={`${name} in ${post.community.name} on Beryl`}
          text={post.text}
          onClose={close}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete this post?"
          description="It can't be edited or brought back. Replies stay, under a note that it was deleted."
          confirmLabel="Delete post"
          pendingLabel="Deleting…"
          pending={del.isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            del.mutate(post.postId, {
              onSuccess: () => {
                close();
                toast({ title: "Post deleted", tone: "success" });
                if (focused) router.push(`/channels/c/${post.community.slug}`);
              },
              onError: (err) =>
                setError(
                  errorText(err, "Couldn't delete the post. Try again."),
                ),
            })
          }
        />
      )}
      {dialog === "remove" && (
        <ConfirmDialog
          title="Remove this post?"
          description={`It's removed for everyone in ${post.community.name}. Its open reports are closed.`}
          confirmLabel="Remove post"
          pendingLabel="Removing…"
          pending={remove.isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            remove.mutate(post.postId, {
              onSuccess: () => {
                close();
                toast({ title: "Post removed", tone: "success" });
              },
              onError: (err) =>
                setError(
                  errorText(err, "Couldn't remove the post. Try again."),
                ),
            })
          }
        />
      )}
      {dialog === "ban" && (
        <ConfirmDialog
          title={`Ban @${post.author.username}?`}
          description={`They leave ${post.community.name}, can't join again or see it, and their posts there are hidden. You can lift the ban later.`}
          confirmLabel="Ban"
          pendingLabel="Banning…"
          pending={ban.isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            ban.mutate(
              { userId: post.author.userId, ban: true },
              {
                onSuccess: () => {
                  close();
                  toast({
                    title: `@${post.author.username} is banned`,
                    tone: "success",
                  });
                },
                onError: (err) =>
                  setError(errorText(err, "Couldn't ban them. Try again.")),
              },
            )
          }
        />
      )}
      {dialog === "block" && (
        <ConfirmDialog
          title={`Block @${post.author.username}?`}
          description="They won't be able to message or call you, and you won't see each other's posts anywhere on Beryl."
          confirmLabel="Block"
          pendingLabel="Blocking…"
          pending={block.isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            block.mutate(true, {
              onSuccess: () => {
                close();
                toast({
                  title: `@${post.author.username} is blocked`,
                  tone: "success",
                });
                router.refresh();
              },
              onError: (err) =>
                setError(errorText(err, "Couldn't block them. Try again.")),
            })
          }
        />
      )}
      {dialog === "report" && (
        <ReportDialog postId={post.postId} onClose={close} />
      )}
    </article>
  );
}

function indent(depth: number) {
  const level = Math.min(depth, 4);
  return {
    ["--indent" as string]: `${level * 20}px`,
    paddingLeft: level ? `calc(20px + ${level * 20}px)` : undefined,
  };
}

function ActionButton({
  label,
  count,
  icon,
  onClick,
  pressed,
  disabled,
  tone,
}: {
  label: string;
  count?: number;
  icon: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  tone?: "accent" | "success";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-11 min-w-11 items-center gap-1 rounded-full px-2.5 text-sm transition-colors duration-fast hover:bg-surface-raised hover:text-text disabled:cursor-not-allowed disabled:opacity-50",
        pressed && tone === "accent" && "text-accent-text",
        pressed && tone === "success" && "text-success",
      )}
    >
      {icon}
      {count !== undefined && count > 0 && (
        <span aria-hidden="true">{formatCompactCount(count)}</span>
      )}
    </button>
  );
}

/** Report a post: a reason and optional details, sent to the community's moderators. */
export function ReportDialog({
  postId,
  onClose,
}: {
  postId: string;
  onClose: () => void;
}) {
  const report = useReportCommunityPost();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reason) {
      setError("Choose a reason.");
      return;
    }
    report.mutate(
      { postId, reason, details: details.trim() || undefined },
      {
        onSuccess: () => {
          toast({
            title: "Report sent",
            description: "The community's moderators will review it.",
            tone: "success",
          });
          onClose();
        },
        onError: (err) =>
          setError(errorText(err, "Couldn't send the report. Try again.")),
      },
    );
  };
  return (
    <Dialog
      title="Report this post"
      description="The moderators see the reason, not who reported it."
      onClose={onClose}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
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
            className="rounded border-hairline border-border-control bg-surface px-3 py-2 text-base font-normal text-text sm:text-sm"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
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
    </Dialog>
  );
}
