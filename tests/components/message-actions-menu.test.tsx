import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MessageActionsMenu, type MessageActionHandlers } from "@/components/chat/message-actions-menu";
import { MessageRow } from "@/components/chat/message-row";
import { getAvailableActions, applyThreadEvent, type AvailableActions, type ThreadMessage } from "@/lib/message-actions";

const VIEWER = "aaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "bbbbbbbbbbbbbbbbbbbbbbbb";
const MIN = 60 * 1000;

function msg(overrides: Partial<ThreadMessage> = {}): ThreadMessage {
  return {
    messageId: "cccccccccccccccccccccccc",
    senderId: VIEWER,
    type: "text",
    text: "Hello",
    attachments: [],
    createdAt: new Date().toISOString(),
    editedAt: null,
    deliveredTo: [VIEWER],
    readBy: [VIEWER],
    isDeleted: false,
    isForwarded: false,
    replyTo: null,
    reactions: [],
    ...overrides,
  };
}

const chatCtx = { viewerId: VIEWER, kind: "chat" as const, canWrite: true, isGroupAdmin: false };
const groupCtx = { viewerId: VIEWER, kind: "group" as const, canWrite: true, isGroupAdmin: false };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function handlers(): MessageActionHandlers {
  return {
    onReact: vi.fn(),
    onReply: vi.fn(),
    onEdit: vi.fn(),
    onForward: vi.fn(),
    onCopy: vi.fn(),
    onDeleteForMe: vi.fn(),
    onDeleteForEveryone: vi.fn(),
    onInfo: vi.fn(),
  };
}

describe("getAvailableActions (which menu items are shown)", () => {
  it("offers everything on your own fresh text message", () => {
    expect(getAvailableActions(msg(), chatCtx)).toEqual({
      react: true,
      reply: true,
      edit: true,
      forward: true,
      copy: true,
      deleteForMe: true,
      deleteForEveryone: true,
      info: true,
    });
  });

  it("hides edit, info and delete-for-everyone on someone else's message", () => {
    const actions = getAvailableActions(msg({ senderId: OTHER }), chatCtx);
    expect(actions).toMatchObject({ edit: false, info: false, deleteForEveryone: false, reply: true, react: true, deleteForMe: true });
  });

  it("drops edit after 15 minutes and delete-for-everyone after 1 hour", () => {
    expect(getAvailableActions(msg({ createdAt: ago(16 * MIN) }), chatCtx)).toMatchObject({ edit: false, deleteForEveryone: true });
    expect(getAvailableActions(msg({ createdAt: ago(61 * MIN) }), chatCtx)).toMatchObject({ edit: false, deleteForEveryone: false });
  });

  it("lets a group admin delete anyone's message for everyone, at any age", () => {
    const old = msg({ senderId: OTHER, createdAt: ago(5 * 60 * MIN) });
    expect(getAvailableActions(old, { ...groupCtx, isGroupAdmin: true }).deleteForEveryone).toBe(true);
    expect(getAvailableActions(old, groupCtx).deleteForEveryone).toBe(false);
  });

  it("only offers delete-for-me on a deleted message", () => {
    const actions = getAvailableActions(msg({ isDeleted: true, text: null }), chatCtx);
    expect(Object.entries(actions).filter(([, v]) => v).map(([k]) => k)).toEqual(["deleteForMe"]);
  });

  it("without send rights: no reply/edit; no reacting in a private chat, but group members can still react", () => {
    expect(getAvailableActions(msg(), { ...chatCtx, canWrite: false })).toMatchObject({ reply: false, edit: false, react: false });
    expect(getAvailableActions(msg(), { ...groupCtx, canWrite: false })).toMatchObject({ reply: false, edit: false, react: true });
  });

  it("never offers edit on a forwarded message, and no copy without text", () => {
    expect(getAvailableActions(msg({ isForwarded: true }), chatCtx).edit).toBe(false);
    expect(getAvailableActions(msg({ type: "image", text: null }), chatCtx).copy).toBe(false);
  });
});

describe("applyThreadEvent", () => {
  it("applies edits, reactions and deletes, and marks quotes of a deleted message", () => {
    const original = msg({ messageId: "111111111111111111111111", text: "plan?" });
    const reply = msg({
      messageId: "222222222222222222222222",
      replyTo: { messageId: original.messageId, senderId: VIEWER, type: "text", text: "plan?", isDeleted: false },
    });

    const edited = applyThreadEvent(original, { type: "edited", messageId: original.messageId, text: "new plan?", editedAt: "2026-10-02T00:00:00.000Z" });
    expect(edited).toMatchObject({ text: "new plan?", editedAt: "2026-10-02T00:00:00.000Z" });
    expect(applyThreadEvent(reply, { type: "edited", messageId: original.messageId, text: "new plan?", editedAt: "x" }).replyTo?.text).toBe("new plan?");

    const reacted = applyThreadEvent(original, { type: "reaction", messageId: original.messageId, reactions: [{ userId: OTHER, emoji: "👍" }] });
    expect(reacted.reactions).toEqual([{ userId: OTHER, emoji: "👍" }]);

    const deleted = applyThreadEvent(reacted, { type: "deleted", messageId: original.messageId });
    expect(deleted).toMatchObject({ isDeleted: true, text: null, reactions: [], attachments: [] });
    expect(applyThreadEvent(reply, { type: "deleted", messageId: original.messageId }).replyTo).toMatchObject({ isDeleted: true, text: null });
  });

  it("returns the same object when an event doesn't concern the message", () => {
    const m = msg();
    expect(applyThreadEvent(m, { type: "reaction", messageId: "ffffffffffffffffffffffff", reactions: [] })).toBe(m);
    expect(applyThreadEvent(m, { type: "read", userId: VIEWER })).toBe(m);
  });
});

describe("MessageActionsMenu", () => {
  const only = (keys: (keyof AvailableActions)[]): AvailableActions => ({
    react: false,
    reply: false,
    edit: false,
    forward: false,
    copy: false,
    deleteForMe: false,
    deleteForEveryone: false,
    info: false,
    ...Object.fromEntries(keys.map((k) => [k, true])),
  });

  it("shows only the allowed actions", () => {
    render(<MessageActionsMenu actions={only(["reply", "forward", "copy", "deleteForMe"])} myReaction={null} align="start" onClose={vi.fn()} {...handlers()} />);
    const names = screen.getAllByRole("menuitem").map((el) => el.textContent);
    expect(names).toEqual(["Reply", "Forward", "Copy", "Delete"]);
    expect(screen.queryByLabelText("React ❤️")).not.toBeInTheDocument();
  });

  it("shows the reaction bar with the current reaction checked, and reacts on click", () => {
    const h = handlers();
    const onClose = vi.fn();
    render(<MessageActionsMenu actions={only(["react"])} myReaction="😂" align="end" onClose={onClose} {...h} />);
    expect(screen.getByLabelText("React 😂")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("React ❤️")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByLabelText("React 👍"));
    expect(h.onReact).toHaveBeenCalledWith("👍");
    expect(onClose).toHaveBeenCalled();
  });

  it("Delete asks who to delete for, offering 'for everyone' only when allowed", () => {
    const h = handlers();
    const { unmount } = render(
      <MessageActionsMenu actions={only(["deleteForMe", "deleteForEveryone"])} myReaction={null} align="end" onClose={vi.fn()} {...h} />
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByRole("menuitem", { name: "Delete for everyone" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete for me" }));
    expect(h.onDeleteForMe).toHaveBeenCalled();
    unmount();

    render(<MessageActionsMenu actions={only(["deleteForMe"])} myReaction={null} align="end" onClose={vi.fn()} {...handlers()} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.queryByRole("menuitem", { name: "Delete for everyone" })).not.toBeInTheDocument();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<MessageActionsMenu actions={only(["reply"])} myReaction={null} align="end" onClose={onClose} {...handlers()} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("MessageRow", () => {
  it("opens the menu from the actions button with the message's allowed actions", () => {
    const message = msg({ senderId: OTHER });
    render(
      <MessageRow
        message={message}
        viewerId={VIEWER}
        isMine={false}
        actions={getAvailableActions(message, chatCtx)}
        handlers={handlers()}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Info" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Reply" })).toBeInTheDocument();
  });

  it("opens the menu on right-click / long-press fallback", () => {
    const message = msg();
    const { container } = render(
      <MessageRow message={message} viewerId={VIEWER} isMine actions={getAvailableActions(message, chatCtx)} handlers={handlers()} />
    );
    fireEvent.contextMenu(container.firstChild as Element);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("has no actions button when nothing is allowed", () => {
    const message = msg();
    const none = getAvailableActions(message, chatCtx);
    const nothing = Object.fromEntries(Object.keys(none).map((k) => [k, false])) as unknown as AvailableActions;
    render(<MessageRow message={message} viewerId={VIEWER} isMine actions={nothing} handlers={handlers()} />);
    expect(screen.queryByRole("button", { name: "Message actions" })).not.toBeInTheDocument();
  });
});
