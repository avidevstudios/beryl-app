"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { ArrowLeft, Phone, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { MessageBubble, type MessageStatus } from "@/components/chat/message-bubble";
import { MessageComposer } from "@/components/chat/message-composer";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import { useChatMessages } from "@/hooks/use-chat-messages";
import { useSendMessage, useMarkChatRead } from "@/hooks/use-send-message";
import { useChatRealtime } from "@/hooks/use-chat-realtime";
import { useCurrentUser } from "@/hooks/use-current-user";
import { MEDIA_KIND_LABELS } from "@/lib/media-config";
import { formatLastSeen } from "@/lib/presence-config";
import type { UploadedAssetRef } from "@/types/media";
import type { ChatListItem, MessageView } from "@/types/api";

interface ChatWindowProps {
  chatId: string;
  otherUser: ChatListItem["otherUser"];
  canMessage: boolean;
}

interface PendingMessage {
  clientTempId: string;
  text: string;
  createdAt: string;
  status: MessageStatus;
}

/**
 * Live/pending messages are held in local component state rather than
 * spliced into the useChatMessages infinite-query cache — that cache
 * represents paginated HISTORY (fetched pages, oldest-loadable-first
 * ordering), and surgically inserting realtime/optimistic entries into it
 * would mean carefully rewriting page boundaries on every event. Keeping
 * them separate and merging only at render time is simpler and easier to
 * reason about, at the cost of one dedupe pass per render (cheap for a
 * single open chat).
 */
export function ChatWindow({ chatId, otherUser, canMessage }: ChatWindowProps) {
  const { data: currentUser } = useCurrentUser();
  const viewerId = currentUser?.user.userId;

  const history = useChatMessages(chatId);
  const sendMutation = useSendMessage(chatId);
  const markReadMutation = useMarkChatRead(chatId);

  const [liveMessages, setLiveMessages] = useState<Map<string, MessageView>>(new Map());
  const [pending, setPending] = useState<Map<string, PendingMessage>>(new Map());
  const [otherIsTyping, setOtherIsTyping] = useState(false);
  const [otherHasRead, setOtherHasRead] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useChatRealtime({
    chatId,
    onNewMessage: (message) => {
      if (message.senderId === viewerId) return; // our own sends arrive via the mutation response instead
      setLiveMessages((prev) => {
        if (prev.has(message.messageId)) return prev;
        const next = new Map(prev);
        next.set(message.messageId, message);
        return next;
      });
      markReadMutation.mutate();
    },
    onRead: (userId) => {
      if (userId !== viewerId) setOtherHasRead(true);
    },
    onTyping: (userId, isTyping) => {
      if (userId !== viewerId) setOtherIsTyping(isTyping);
    },
  });

  useEffect(() => {
    if (chatId) markReadMutation.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  const { ref: topRef, inView: topInView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = history;
  useEffect(() => {
    if (topInView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [topInView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const historyOldestFirst = useMemo(() => {
    const pages = history.data?.pages ?? [];
    // Pages arrive newest-page-first (page 0 = most recent N messages);
    // within a page, items are also newest-first (server sort order).
    // Reverse both levels to get oldest-to-newest for top-to-bottom display.
    return [...pages].reverse().flatMap((page) => [...page.items].reverse());
  }, [history.data]);

  const combined = useMemo(() => {
    const seen = new Set(historyOldestFirst.map((m) => m.messageId));
    const live = Array.from(liveMessages.values())
      .filter((m) => !seen.has(m.messageId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return [...historyOldestFirst, ...live];
  }, [historyOldestFirst, liveMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [combined.length, pending.size]);

  const handleSend = (text: string, attachments?: UploadedAssetRef[]) => {
    const clientTempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Pending bubbles show a label for media ("📷 Photo") until the server
    // returns the verified attachment — the optimistic entry never holds a URL.
    const firstAttachment = attachments?.[0];
    const pendingText = firstAttachment
      ? [MEDIA_KIND_LABELS[firstAttachment.kind], text].filter(Boolean).join(" · ")
      : text;
    setPending((prev) =>
      new Map(prev).set(clientTempId, {
        clientTempId,
        text: pendingText,
        createdAt: new Date().toISOString(),
        status: "pending",
      })
    );

    sendMutation.mutate(attachments ? { text, attachments } : text, {
      onSuccess: (result) => {
        setPending((prev) => {
          const next = new Map(prev);
          next.delete(clientTempId);
          return next;
        });
        setLiveMessages((prev) => {
          if (prev.has(result.message.messageId)) return prev;
          const next = new Map(prev);
          next.set(result.message.messageId, result.message);
          return next;
        });
      },
      onError: () => {
        setPending((prev) => {
          const next = new Map(prev);
          const entry = next.get(clientTempId);
          if (entry) next.set(clientTempId, { ...entry, status: "failed" });
          return next;
        });
      },
    });
  };

  if (history.isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <header className="flex items-center gap-3 border-b border-border p-3">
        <Link href="/chat" className="md:hidden" aria-label="Back to chats">
          <ArrowLeft className="h-5 w-5 text-text" />
        </Link>
        <Link href={`/u/${otherUser.userId}`} className="flex flex-1 items-center gap-3">
          <Avatar src={otherUser.avatarUrl} name={otherUser.name} size="sm" online={otherUser.isOnline} />
          <div>
            <p className="font-medium text-text">{otherUser.name}</p>
            <p className="text-xs text-text-muted">
              {otherIsTyping
                ? "typing…"
                : otherUser.isOnline
                  ? "Online"
                  : otherUser.lastSeenAt
                    ? formatLastSeen(otherUser.lastSeenAt)
                    : `@${otherUser.username}`}
            </p>
          </div>
        </Link>
        <Phone className="h-5 w-5 text-text-muted" aria-label="Voice call (coming in a later phase)" />
        <Video className="h-5 w-5 text-text-muted" aria-label="Video call (coming in a later phase)" />
      </header>

      <div className="flex-1 overflow-y-auto p-3">
        {history.hasNextPage && (
          <div ref={topRef} className="flex justify-center py-2">
            {history.isFetchingNextPage && <Spinner className="h-4 w-4" />}
          </div>
        )}

        {combined.length === 0 && pending.size === 0 ? (
          <EmptyState title="No messages yet" description="Say hello 👋" />
        ) : (
          <div className="flex flex-col gap-2">
            {combined.map((message) => (
              <MessageBubble
                key={message.messageId}
                message={message}
                isMine={message.senderId === viewerId}
                status="sent"
                isReadByOther={otherHasRead}
              />
            ))}
            {Array.from(pending.values()).map((p) => (
              <MessageBubble
                key={p.clientTempId}
                message={{ text: p.text, createdAt: p.createdAt }}
                isMine
                status={p.status}
              />
            ))}
          </div>
        )}
        {otherIsTyping && <TypingIndicator />}
        <div ref={bottomRef} />
      </div>

      <MessageComposer
        chatId={chatId}
        onSend={handleSend}
        uploadContext={{ purpose: "chat_message", targetId: chatId }}
        disabled={!canMessage}
        disabledReason="You're no longer able to message this person."
      />
    </div>
  );
}
