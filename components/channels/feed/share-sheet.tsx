"use client";

import { useState } from "react";
import { Check, Copy, Share } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useInbox } from "@/hooks/use-inbox";
import { useSendPostToChat, useShareVideo } from "@/hooks/use-videos";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { postShareUrl } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import type { InboxItem, VideoPost } from "@/types/api";

interface ShareSheetProps {
  post: VideoPost;
  onClose: () => void;
  /** The new share count once a share went through. */
  onShared: (shareCount: number) => void;
}

/**
 * Phase C-1: share a post. The phone's share sheet (Web Share API) where the
 * browser has one, Copy link, and Send in a Beryl chat (a normal message with
 * the link, so the usual who-can-message rules apply). Each person's shares of
 * a post count once.
 */
export function ShareSheet({ post, onClose, onShared }: ShareSheetProps) {
  const url = postShareUrl(post.videoId);
  const share = useShareVideo();
  const send = useSendPostToChat();
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 250);
  const inbox = useInbox("all", q);
  const conversations = inbox.data?.pages[0]?.items ?? [];
  const canUseShareSheet = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const counted = () => share.mutate(post.videoId, { onSuccess: (r) => onShared(r.shareCount) });

  const shareToApps = async () => {
    try {
      await navigator.share({ title: `${post.channel.displayName} on Beryl`, text: post.caption ?? undefined, url });
      counted();
    } catch (err) {
      // Closing the phone's sheet isn't an error.
      if (!(err instanceof DOMException && err.name === "AbortError")) setNotice("Couldn't open the share options. Copy the link instead.");
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      counted();
    } catch {
      setNotice(`Copy this link: ${url}`);
    }
  };

  const sendTo = (item: InboxItem) => {
    const key = `${item.kind}:${item.id}`;
    setFailed(({ [key]: _gone, ...rest }) => rest);
    send.mutate(
      { kind: item.kind, id: item.id, text: url },
      {
        onSuccess: () => {
          setSent((s) => new Set(s).add(key));
          counted();
        },
        onError: (err) => setFailed((f) => ({ ...f, [key]: err instanceof ApiError ? err.message : "Couldn't send. Try again." })),
      }
    );
  };

  return (
    <Dialog title="Share" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {canUseShareSheet && (
            <Button variant="secondary" onClick={() => void shareToApps()}>
              <Share className="h-5 w-5" aria-hidden="true" /> Share to apps
            </Button>
          )}
          <Button variant="secondary" onClick={() => void copyLink()}>
            {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
            {copied ? "Link copied" : "Copy link"}
          </Button>
        </div>
        {notice && (
          <p role="status" className="break-all text-sm text-text">
            {notice}
          </p>
        )}

        <h3 className="pt-2 text-sm font-medium text-text">Send in a Beryl chat</h3>
        <SearchField label="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={60} />
        {inbox.isLoading ? (
          <div className="flex justify-center py-4">
            <Spinner className="h-5 w-5" />
          </div>
        ) : conversations.length === 0 ? (
          <p className="py-2 text-sm text-text-muted">{q ? `Nothing called "${q}" in your chats.` : "No chats yet."}</p>
        ) : (
          <ul aria-label="Your chats" className="flex flex-col">
            {conversations.map((item) => {
              const key = `${item.kind}:${item.id}`;
              const done = sent.has(key);
              const blocked = item.canMessage === false;
              return (
                <li key={key} className="flex items-center gap-3 border-b-hairline border-border py-2">
                  <Avatar src={item.avatarUrl} name={item.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text">{item.name}</p>
                    {failed[key] && (
                      <p role="alert" className="text-xs text-danger">
                        {failed[key]}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant={done ? "ghost" : "secondary"}
                    disabled={done || blocked || (send.isPending && send.variables?.id === item.id)}
                    onClick={() => sendTo(item)}
                    aria-label={done ? `Sent to ${item.name}` : blocked ? `Can't message ${item.name}` : `Send to ${item.name}`}
                  >
                    {done ? "Sent" : blocked ? "Can't message" : "Send"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
