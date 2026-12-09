"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { BackButton, backButtonClass } from "@/components/ui/top-bar";
import { useInView } from "react-intersection-observer";
import { Info, Phone, Video, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { MessageBubble, type MessageStatus } from "@/components/chat/message-bubble";
import { MessageRow } from "@/components/chat/message-row";
import { MessageComposer } from "@/components/chat/message-composer";
import { ForwardDialog } from "@/components/chat/forward-dialog";
import { MessageInfoDialog } from "@/components/chat/message-info-dialog";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import { useGroupInfo, useGroupMembers } from "@/hooks/use-groups";
import {
  useGroupMessages,
  useSendGroupMessage,
  useMarkGroupRead,
  useMarkGroupDelivered,
} from "@/hooks/use-group-messages";
import { useGroupRealtime } from "@/hooks/use-group-realtime";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCallStore } from "@/store/call-store";
import { GroupCallBanner, useGroupCall } from "@/components/calls/group-call-banner";
import { useMessageThread } from "@/hooks/use-message-thread";
import { useMessageInteractions } from "@/hooks/use-message-interactions";
import { MEDIA_KIND_LABELS } from "@/lib/media-config";
import { getDeliveryState } from "@/lib/message-actions";
import type { UploadedAssetRef } from "@/types/media";
import type { GroupMessageView } from "@/types/api";
import { openInBitKorra } from "@/lib/bitkorra-handoff";

interface GroupChatWindowProps {
  groupId: string;
}

interface PendingMessage {
  clientTempId: string;
  text: string;
  createdAt: string;
  status: MessageStatus;
}

/**
 * Mirrors ChatWindow (Phase 5) closely — same local-state merge strategy
 * for history + live + pending messages, same reasoning for why (see
 * that file's comment). The real differences here are group-specific:
 * sender-name labels (multiple possible senders, not just "the other
 * person"), a member-name lookup for those labels, and canSendMessages
 * coming from GroupInfo instead of a 1:1 relationship check. Phase 10:
 * ticks count against every other current member, and admins may delete
 * anyone's message.
 */
export function GroupChatWindow({ groupId }: GroupChatWindowProps) {
  const { data: currentUser } = useCurrentUser();
  const viewerId = currentUser?.user.userId;

  const { data: info, isLoading: infoLoading } = useGroupInfo(groupId);
  const callActions = useCallStore((s) => s.actions);
  const inCall = useCallStore((s) => Boolean(s.call && s.call.phase !== "ended"));
  const { data: groupCall } = useGroupCall(groupId);
  const { data: membersData } = useGroupMembers(groupId);
  const history = useGroupMessages(groupId);
  const sendMutation = useSendGroupMessage(groupId);
  const markReadMutation = useMarkGroupRead(groupId);
  const markDeliveredMutation = useMarkGroupDelivered(groupId);
  const thread = useMessageThread<GroupMessageView>("group", groupId, history.data);

  const [pending, setPending] = useState<Map<string, PendingMessage>>(new Map());
  const [typingUserIds, setTypingUserIds] = useState<Set<string>>(new Set());
  const readPendingRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const nameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of membersData?.members ?? []) {
      map.set(member.userId, member.name);
    }
    return map;
  }, [membersData]);
  const memberIds = useMemo(() => (membersData?.members ?? []).map((m) => m.userId), [membersData]);

  const nameOf = (userId: string) => (userId === viewerId ? "You" : nameByUserId.get(userId) ?? "Former member");
  const interactions = useMessageInteractions({
    kind: "group",
    viewerId,
    canWrite: info?.canSendMessages ?? false,
    isGroupAdmin: info?.viewerRole === "admin",
    applyEvent: thread.applyEvent,
    hideMessage: thread.hideMessage,
    nameOf,
  });

  useGroupRealtime({
    groupId,
    onNewMessage: (message) => {
      if (message.senderId === viewerId) return;
      thread.addLiveMessage(message);
      if (document.visibilityState === "visible") {
        markReadMutation.mutate();
      } else {
        readPendingRef.current = true;
        markDeliveredMutation.mutate([message.messageId]);
      }
    },
    onMessageEvent: thread.applyEvent,
    onTyping: (userId, isTyping) => {
      if (userId === viewerId) return;
      setTypingUserIds((prev) => {
        const next = new Set(prev);
        if (isTyping) next.add(userId);
        else next.delete(userId);
        return next;
      });
    },
  });

  useEffect(() => {
    if (groupId) markReadMutation.mutate();
    const onVisible = () => {
      if (document.visibilityState === "visible" && readPendingRef.current) {
        readPendingRef.current = false;
        markReadMutation.mutate();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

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

  if (infoLoading || history.isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <h1 className="sr-only">Group</h1>
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (!info) {
    return <EmptyState titleAs="h1" title="Couldn't load this group" description="Something went wrong. Try again." />;
  }

  const typingNames = Array.from(typingUserIds)
    .map((id) => nameByUserId.get(id))
    .filter((name): name is string => Boolean(name));

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2.5 border-b border-line/10 px-4 pb-3 pt-4 lg:px-5">
        <BackButton href="/groups" label="Back to groups" className="lg:hidden" />
        <Link href={`/groups/${groupId}/info`} className="flex min-w-0 flex-1 items-center gap-2.5">
          <Avatar src={info.avatarUrl} name={info.name} size="nav" />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-text">{info.name}</h1>
            <p className={cn("truncate text-xs", typingNames.length > 0 ? "text-accent-text" : "text-text-muted")}>
              {typingNames.length > 0 ? `${typingNames.join(", ")} typing…` : `${info.memberCount} members`}
            </p>
          </div>
        </Link>
        {/* Phase 12c: starts a group call (or joins the ongoing one). The server checks who may start. */}
        {(["voice", "video"] as const).map((type) => {
          const Icon = type === "video" ? Video : Phone;
          const ongoing = groupCall?.call;
          return (
            <button
              key={type}
              type="button"
              className={cn(backButtonClass, "disabled:opacity-40")}
              aria-label={ongoing ? `Join the group call` : `Start a group ${type} call`}
              title={ongoing ? "Join the ongoing call" : undefined}
              disabled={!callActions || inCall || (!ongoing && !info.canSendMessages)}
              onClick={() =>
                void (ongoing
                  ? callActions?.joinGroupCall(ongoing)
                  : callActions?.startGroupCall({ groupId, name: info.name, avatarUrl: info.avatarUrl }, type))
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </button>
          );
        })}
        <Link href={`/groups/${groupId}/info`} aria-label="Group info" className={backButtonClass}>
          <Info className="h-5 w-5" aria-hidden="true" />
        </Link>
      </header>
      <GroupCallBanner groupId={groupId} />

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
                deliveryState={getDeliveryState(message, memberIds)}
                senderName={message.senderId === viewerId ? undefined : nameByUserId.get(message.senderId)}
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
        {typingNames.length > 0 && <TypingIndicator />}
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
        chatId={groupId}
        typingEndpoint={`/api/groups/${groupId}/typing`}
        onSend={handleSend}
        uploadContext={{ purpose: "group_message", targetId: groupId }}
        disabled={!info.canSendMessages}
        disabledReason="Only admins can send messages in this group."
        // Phase I-5: send crypto to a member from Beryva (the Wallet area may ask to unlock first).
        onCrypto={() => openInBitKorra(`/wallet/send?group=${groupId}`)}
        {...interactions.composerProps}
      />

      {interactions.forwardingId && <ForwardDialog onForward={interactions.forward} onClose={interactions.closeForward} />}
      {interactions.infoId && <MessageInfoDialog messageId={interactions.infoId} onClose={interactions.closeInfo} />}
    </div>
  );
}
