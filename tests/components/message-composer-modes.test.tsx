import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageComposer } from "@/components/chat/message-composer";

describe("MessageComposer reply and edit modes (Phase 10)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sent: true }) }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows who you're replying to and cancels with the X", async () => {
    const user = userEvent.setup();
    const onCancelReply = vi.fn();
    render(
      <MessageComposer
        chatId="chat-1"
        onSend={vi.fn()}
        replyingTo={{ senderName: "Michael Brown", snippet: "What about our plan for this weekend?" }}
        onCancelReply={onCancelReply}
      />
    );
    expect(screen.getByText("Replying to Michael Brown")).toBeInTheDocument();
    expect(screen.getByText("What about our plan for this weekend?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel reply" }));
    expect(onCancelReply).toHaveBeenCalled();
  });

  it("edit mode pre-fills the text, hides attachments, and saves through onSubmitEdit (not onSend)", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onSubmitEdit = vi.fn();
    render(
      <MessageComposer
        chatId="chat-1"
        onSend={onSend}
        uploadContext={{ purpose: "chat_message", targetId: "chat-1" }}
        editing={{ key: "m1", text: "Can't wait!", allowEmpty: false }}
        onSubmitEdit={onSubmitEdit}
        onCancelEdit={vi.fn()}
      />
    );
    const input = screen.getByLabelText("Type a message");
    expect(input).toHaveValue("Can't wait!");
    expect(screen.queryByRole("button", { name: "Attach file" })).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "Can't wait!!");
    await user.click(screen.getByRole("button", { name: "Save edit" }));
    expect(onSubmitEdit).toHaveBeenCalledWith("Can't wait!!");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("can't save an emptied text message, and Escape cancels editing", async () => {
    const user = userEvent.setup();
    const onCancelEdit = vi.fn();
    render(
      <MessageComposer
        chatId="chat-1"
        onSend={vi.fn()}
        editing={{ key: "m1", text: "keep", allowEmpty: false }}
        onSubmitEdit={vi.fn()}
        onCancelEdit={onCancelEdit}
      />
    );
    const input = screen.getByLabelText("Type a message");
    await user.clear(input);
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled();
    await user.type(input, "{Escape}");
    expect(onCancelEdit).toHaveBeenCalled();
  });
});
