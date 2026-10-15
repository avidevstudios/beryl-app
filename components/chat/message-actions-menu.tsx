"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Reply, Pencil, Forward, Copy, Trash2, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { QUICK_REACTIONS, type QuickReaction } from "@/lib/message-actions-config";
import type { AvailableActions } from "@/lib/message-actions";

export interface MessageActionHandlers {
  onReact: (emoji: QuickReaction) => void;
  onReply: () => void;
  onEdit: () => void;
  onForward: () => void;
  onCopy: () => void;
  onDeleteForMe: () => void;
  onDeleteForEveryone: () => void;
  onInfo: () => void;
}

interface MessageActionsMenuProps extends MessageActionHandlers {
  actions: AvailableActions;
  /** The viewer's current reaction, highlighted in the bar (tapping it again removes it). */
  myReaction: string | null;
  align: "start" | "end";
  onClose: () => void;
  /** The button that toggles the menu — pointer-downs on it aren't "outside" clicks. */
  triggerRef?: RefObject<HTMLElement | null>;
}

/**
 * Phase 10 — the per-message menu from docs/design (mockup-1 / mockup-3
 * "Message states & options"): a quick reaction bar above Reply / Edit /
 * Forward / Copy / Delete / Info. Only the actions in `actions` are shown;
 * Delete opens an in-place choice between "for me" and "for everyone".
 */
export function MessageActionsMenu({
  actions,
  myReaction,
  align,
  onClose,
  triggerRef,
  ...handlers
}: MessageActionsMenuProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      triggerRef?.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || triggerRef?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [onClose, triggerRef]);

  // Focus goes back to the trigger first, so a dialog the action opens (Info, Forward) returns focus there.
  const run = (fn: () => void) => () => {
    triggerRef?.current?.focus();
    fn();
    onClose();
  };

  const items: { key: string; label: string; icon: typeof Reply; show: boolean; onClick: () => void; danger?: boolean }[] = [
    { key: "reply", label: "Reply", icon: Reply, show: actions.reply, onClick: run(handlers.onReply) },
    { key: "edit", label: "Edit", icon: Pencil, show: actions.edit, onClick: run(handlers.onEdit) },
    { key: "forward", label: "Forward", icon: Forward, show: actions.forward, onClick: run(handlers.onForward) },
    { key: "copy", label: "Copy", icon: Copy, show: actions.copy, onClick: run(handlers.onCopy) },
    {
      key: "delete",
      label: "Delete",
      icon: Trash2,
      show: actions.deleteForMe || actions.deleteForEveryone,
      onClick: () => setConfirmingDelete(true),
      danger: true,
    },
    { key: "info", label: "Info", icon: Info, show: actions.info, onClick: run(handlers.onInfo) },
  ];

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Message actions"
      className={cn(
        "absolute top-full z-30 mt-1 w-52 overflow-hidden rounded-lg border border-border bg-surface text-sm text-text shadow-xl",
        align === "end" ? "right-0" : "left-0"
      )}
    >
      {actions.react && !confirmingDelete && (
        <div className="flex items-center justify-between gap-1 border-b border-border px-2 py-1.5" aria-label="React">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitemradio"
              aria-checked={myReaction === emoji}
              aria-label={`React ${emoji}`}
              onClick={run(() => handlers.onReact(emoji))}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-110 hover:bg-surface-elevated",
                myReaction === emoji && "bg-primary/15 ring-1 ring-primary"
              )}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {confirmingDelete ? (
        <div className="py-1">
          <p className="px-3 py-1.5 text-xs text-text-muted">Delete message?</p>
          {actions.deleteForEveryone && (
            <button type="button" role="menuitem" onClick={run(handlers.onDeleteForEveryone)} className="block w-full px-3 py-2 text-left text-error hover:bg-surface-elevated">
              Delete for everyone
            </button>
          )}
          {actions.deleteForMe && (
            <button type="button" role="menuitem" onClick={run(handlers.onDeleteForMe)} className="block w-full px-3 py-2 text-left text-error hover:bg-surface-elevated">
              Delete for me
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => setConfirmingDelete(false)} className="block w-full px-3 py-2 text-left hover:bg-surface-elevated">
            Cancel
          </button>
        </div>
      ) : (
        <div className="py-1">
          {items
            .filter((item) => item.show)
            .map(({ key, label, icon: Icon, onClick, danger }) => (
              <button
                key={key}
                type="button"
                role="menuitem"
                onClick={onClick}
                className={cn("flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-elevated", danger && "text-error")}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
