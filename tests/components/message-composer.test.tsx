import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageComposer } from "@/components/chat/message-composer";

describe("MessageComposer", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sent: true }) })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls onSend with the trimmed text and clears the input on submit", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<MessageComposer chatId="chat-1" onSend={onSend} />);

    const input = screen.getByLabelText("Type a message");
    await user.type(input, "  hello world  ");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledWith("hello world");
    expect(input).toHaveValue("");
  });

  it("does not call onSend for empty/whitespace-only input", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<MessageComposer chatId="chat-1" onSend={onSend} />);

    const button = screen.getByRole("button", { name: "Send message" });
    expect(button).toBeDisabled();

    const input = screen.getByLabelText("Type a message");
    await user.type(input, "   ");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("broadcasts a typing signal to the chat's typing endpoint while the user types", async () => {
    const user = userEvent.setup();
    render(<MessageComposer chatId="chat-42" onSend={() => {}} />);

    const input = screen.getByLabelText("Type a message");
    await user.type(input, "h");

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/chats/chat-42/typing",
        expect.objectContaining({ method: "POST" })
      );
    });
  });

  it("uses the typingEndpoint override instead of the default chat URL when provided (group chat)", async () => {
    const user = userEvent.setup();
    render(
      <MessageComposer chatId="group-7" typingEndpoint="/api/groups/group-7/typing" onSend={() => {}} />
    );

    const input = screen.getByLabelText("Type a message");
    await user.type(input, "h");

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/groups/group-7/typing",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(global.fetch).not.toHaveBeenCalledWith("/api/chats/group-7/typing", expect.anything());
  });

  it("renders a disabled state with the given reason instead of the input", () => {
    render(
      <MessageComposer chatId="chat-1" onSend={() => {}} disabled disabledReason="You can't message this person." />
    );
    expect(screen.getByText("You can't message this person.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Type a message")).not.toBeInTheDocument();
  });
});
