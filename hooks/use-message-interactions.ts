"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMessageActions } from "@/hooks/use-message-actions";
import { ApiError } from "@/lib/api-client";
import {
  describeMessage,
  getAvailableActions,
  type ActionContext,
  type AvailableActions,
  type ThreadEvent,
  type ThreadMessage,
} from "@/lib/message-actions";
import type { MessageActionHandlers } from "@/components/chat/message-actions-menu";

interface UseMessageInteractionsOptions {
  kind: "chat" | "group";
  viewerId: string | undefined;
  /** Can the viewer send here right now (canMessage / canSendMessages)? */
  canWrite: boolean;
  isGroupAdmin: boolean;
  applyEvent: (event: ThreadEvent) => void;
  hideMessage: (messageId: string) => void;
  /** Display name for a sender id ("You" for the viewer). */
  nameOf: (userId: string) => string;
}

const HIGHLIGHT_MS = 1600;

/**
 * Phase 10 — everything ChatWindow and GroupChatWindow share for message
 * actions: which actions a message offers, the handlers behind the menu,
 * reply/edit composer state, the forward/info dialogs' target, jumping to
 * a quoted message, and one inline error line for failed actions.
 */
export function useMessageInteractions({
  kind,
  viewerId,
  canWrite,
  isGroupAdmin,
  applyEvent,
  hideMessage,
  nameOf,
}: UseMessageInteractionsOptions) {
  const mutations = useMessageActions(kind, applyEvent);
  const [replyingTo, setReplyingTo] = useState<ThreadMessage | null>(null);
  const [editing, setEditing] = useState<ThreadMessage | null>(null);
  const [forwardingId, setForwardingId] = useState<string | null>(null);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
  }, []);

  const fail = (err: unknown, fallback: string) => setActionError(err instanceof ApiError ? err.message : fallback);

  const actionsFor = (message: ThreadMessage): AvailableActions => {
    if (!viewerId) return getAvailableActions(message, { viewerId: "", kind, canWrite: false, isGroupAdmin: false });
    const ctx: ActionContext = { viewerId, kind, canWrite, isGroupAdmin };
    return getAvailableActions(message, ctx);
  };

  const handlersFor = (message: ThreadMessage): MessageActionHandlers => ({
    onReact: (emoji) => {
      setActionError(null);
      mutations.react.mutate({ messageId: message.messageId, emoji }, { onError: (e) => fail(e, "Couldn't react to that message.") });
    },
    onReply: () => {
      setEditing(null);
      setReplyingTo(message);
    },
    onEdit: () => {
      setReplyingTo(null);
      setEditing(message);
    },
    onForward: () => setForwardingId(message.messageId),
    onCopy: () => {
      if (!message.text) return;
      // The clipboard API only exists in secure contexts (https / localhost).
      if (!navigator.clipboard) {
        setActionError("Copying isn't available here.");
        return;
      }
      navigator.clipboard.writeText(message.text).catch(() => setActionError("Couldn't copy the text."));
    },
    onDeleteForMe: () => {
      setActionError(null);
      mutations.deleteForMe.mutate(message.messageId, {
        onSuccess: () => hideMessage(message.messageId),
        onError: (e) => fail(e, "Couldn't delete the message."),
      });
    },
    onDeleteForEveryone: () => {
      setActionError(null);
      mutations.deleteForEveryone.mutate(message.messageId, { onError: (e) => fail(e, "Couldn't delete the message.") });
    },
    onInfo: () => setInfoId(message.messageId),
  });

  const submitEdit = (text: string) => {
    const target = editing;
    setEditing(null);
    if (!target || text === (target.text ?? "")) return;
    setActionError(null);
    mutations.edit.mutate({ messageId: target.messageId, text }, { onError: (e) => fail(e, "Couldn't edit the message.") });
  };

  const scrollToMessage = useCallback((messageId: string) => {
    const el = document.getElementById(`message-${messageId}`);
    if (!el) {
      setActionError("The original message isn't loaded — scroll up to find it.");
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedId(messageId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
  }, []);

  const forward = (targets: { kind: "chat" | "group"; id: string }[]) =>
    mutations.forward.mutateAsync({ messageId: forwardingId ?? "", targets });

  return {
    actionsFor,
    handlersFor,
    /** The parent sends the reply id with the next message, then calls clearReply. */
    replyingTo,
    clearReply: () => setReplyingTo(null),
    composerProps: {
      replyingTo: replyingTo
        ? { senderName: nameOf(replyingTo.senderId), snippet: describeMessage(replyingTo) }
        : null,
      onCancelReply: () => setReplyingTo(null),
      editing: editing
        ? { key: editing.messageId, text: editing.text ?? "", allowEmpty: editing.type !== "text" }
        : null,
      onSubmitEdit: submitEdit,
      onCancelEdit: () => setEditing(null),
    },
    forwardingId,
    closeForward: () => setForwardingId(null),
    forward,
    infoId,
    closeInfo: () => setInfoId(null),
    actionError,
    clearActionError: () => setActionError(null),
    highlightedId,
    scrollToMessage,
  };
}
