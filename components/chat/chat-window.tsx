"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { Phone, Video, X } from "lucide-react";
import { BackButton, backButtonClass } from "@/components/ui/top-bar";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { MessageBubble, type MessageStatus } from "@/components/chat/message-bubble";
import { MessageRow } from "@/components/chat/message-row";
import { MessageComposer } from "@/components/chat/message-composer";
import { ForwardDialog } from "@/components/chat/forward-dialog";
import { MessageInfoDialog } from "@/components/chat/message-info-dialog";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import { useChatMessages } from "@/hooks/use-chat-messages";
import { useSendMessage, useMarkChatRead, useMarkChatDelivered } from "@/hooks/use-send-message";
import { useChatRealtime } from "@/hooks/use-chat-realtime";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCallStore } from "@/store/call-store";
import { useMessageThread } from "@/hooks/use-message-thread";
import { useMessageInteractions } from "@/hooks/use-message-interactions";
import { MEDIA_KIND_LABELS } from "@/lib/media-config";
import { formatLastSeen } from "@/lib/presence-config";
import { getDeliveryState } from "@/lib/message-actions";
import type { UploadedAssetRef } from "@/types/media";
import type { ChatListItem, MessageView } from "@/types/api";
import { openInBitKorra } from "@/lib/bitkorra-handoff";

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
 * single open chat). Phase 10: that merge, plus applying edits/deletes/
 * reactions/receipts to both halves, lives in useMessageThread.
 */
export function ChatWindow({ chatId, otherUser, canMessage }: ChatWindowProps) {
  const { data: currentUser } = useCurrentUser();
  const viewerId = currentUser?.user.userId;

  const callActions = useCallStore((s) => s.actions);
  const inCall = useCallStore((s) => Boolean(s.call && s.call.phase !== "ended"));

  const history = useChatMessages(chatId);
  const sendMutation = useSendMessage(chatId);
  const markReadMutation = useMarkChatRead(chatId);
  const markDeliveredMutation = useMarkChatDelivered(chatId);
  const thread = useMessageThread<MessageView>("chat", chatId, history.data);

  const [pending, setPending] = useState<Map<string, PendingMessage>>(new Map());
  const [otherIsTyping, setOtherIsTyping] = useState(false);
  const readPendingRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const nameOf = (userId: string) => (userId === viewerId ? "You" : otherUser.name);
  const interactions = useMessageInteractions({
    kind: "chat",
    viewerId,
    canWrite: canMessage,
    isGroupAdmin: false,
    applyEvent: thread.applyEvent,
    hideMessage: thread.hideMessage,
    nameOf,
  });

  useChatRealtime({
    chatId,
    onNewMessage: (message) => {
      if (message.senderId === viewerId) return; // our own sends arrive via the mutation response instead
      thread.addLiveMessage(message);
      // Phase 10: a visible chat reads it; a background tab only acknowledges delivery until it's seen.
      if (document.visibilityState === "visible") {
        markReadMutation.mutate();
      } else {
        readPendingRef.current = true;
        markDeliveredMutation.mutate([message.messageId]);
      }
    },
    onMessageEvent: thread.applyEvent,
    onTyping: (userId, isTyping) => {
      if (userId !== viewerId) setOtherIsTyping(isTyping);
    },
  });

  useEffect(() => {
    if (chatId) markReadMutation.mutate();
    const onVisible = () => {
      if (document.visibilityState === "visible" && readPendingRef.current) {
        readPendingRef.current = false;
        markReadMutation.mutate();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  const { ref: topRef, inView: topInView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = history;
  useEffect(() => {
    if (topInView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [topInView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const messages = thread.messages;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, pending.size]);

  const handleSend = (text: string, attachments?: UploadedAssetRef[]) => {
    const clientTempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const replyToMessageId = interactions.replyingTo?.messageId;
    interactions.clearReply();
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

    const body = attachments || replyToMessageId ? { text, attachments, replyToMessageId } : text;
    sendMutation.mutate(body, {
      onSuccess: (result) => {
        setPending((prev) => {
          const next = new Map(prev);
          next.delete(clientTempId);
          return next;
        });
        thread.addLiveMessage(result.message);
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
        <h1 className="sr-only">Chat with {otherUser.name}</h1>
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      {/* Phase UI: the Chat design header: back, avatar (teal ring while online), name, status, round call buttons. */}
      <header className="flex items-center gap-2.5 border-b border-line/10 px-4 pb-3 pt-4 lg:px-5">
        <BackButton href="/chat" label="Back to chats" className="lg:hidden" />
        <Link href={`/u/${otherUser.userId}`} className="flex min-w-0 flex-1 items-center gap-2.5">
          <Avatar src={otherUser.avatarUrl} name={otherUser.name} size="nav" ring={otherUser.isOnline === true} />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-text">{otherUser.name}</h1>
            <p className={cn("truncate text-xs", otherIsTyping || otherUser.isOnline ? "text-accent-text" : "text-text-muted")}>
              {otherIsTyping
                ? "typing…"
                : otherUser.isOnline
                  ? "online"
                  : otherUser.lastSeenAt
                    ? formatLastSeen(otherUser.lastSeenAt)
                    : `@${otherUser.username}`}
            </p>
          </div>
        </Link>
        {/* Phase 12b: the server re-checks canCall; a refusal shows on the call screen. */}
        <button
          type="button"
          className={cn(backButtonClass, "disabled:opacity-40")}
          aria-label={`Voice call ${otherUser.name}`}
          disabled={!callActions || inCall}
          onClick={() => void callActions?.startCall(otherUser, "voice")}
        >
          <Phone className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cn(backButtonClass, "disabled:opacity-40")}
          aria-label={`Video call ${otherUser.name}`}
          disabled={!callActions || inCall}
          onClick={() => void callActions?.startCall(otherUser, "video")}
        >
          <Video className="h-5 w-5" aria-hidden="true" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-3">
        {history.hasNextPage && (
          <div ref={topRef} className="flex justify-center py-2">
            {history.isFetchingNextPage && <Spinner className="h-4 w-4" />}
          </div>
        )}

        {messages.length === 0 && pending.size === 0 ? (
          <EmptyState title="No messages yet" description="Say hello 👋" />
        ) : (
          <div className="flex flex-col gap-2">
            {messages.map((message) => (
              <MessageRow
                key={message.messageId}
                message={message}
                viewerId={viewerId ?? ""}
                isMine={message.senderId === viewerId}
                deliveryState={getDeliveryState(message, [otherUser.userId])}
                replySenderName={message.replyTo?.senderId ? nameOf(message.replyTo.senderId) : undefined}
                onQuoteClick={interactions.scrollToMessage}
                reactionUserName={nameOf}
                highlighted={interactions.highlightedId === message.messageId}
                actions={interactions.actionsFor(message)}
                handlers={interactions.handlersFor(message)}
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

      {interactions.actionError && (
        <div role="alert" className="flex items-center gap-2 border-t border-border bg-error/10 px-3 py-2 text-sm text-error">
          <span className="flex-1">{interactions.actionError}</span>
          <button type="button" onClick={interactions.clearActionError} aria-label="Dismiss">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <MessageComposer
        chatId={chatId}
        onSend={handleSend}
        uploadContext={{ purpose: "chat_message", targetId: chatId }}
        disabled={!canMessage}
        disabledReason="You're no longer able to message this person."
        // Phase I-5: send crypto from Beryva in this chat (the Wallet area may ask to unlock first).
        onCrypto={() => openInBitKorra(`/wallet/send?chat=${chatId}`)}
        {...interactions.composerProps}
      />

      {interactions.forwardingId && <ForwardDialog onForward={interactions.forward} onClose={interactions.closeForward} />}
      {interactions.infoId && <MessageInfoDialog messageId={interactions.infoId} onClose={interactions.closeInfo} />}
    </div>
  );
}
