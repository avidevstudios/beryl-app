import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MessageBubble } from "@/components/chat/message-bubble";

const baseMessage = { text: "Hello there", createdAt: new Date().toISOString() };

describe("MessageBubble", () => {
  it("renders the message text", () => {
    render(<MessageBubble message={baseMessage} isMine={false} status="sent" />);
    expect(screen.getByText("Hello there")).toBeInTheDocument();
  });

  it("shows a pending indicator for an own message still sending", () => {
    render(<MessageBubble message={baseMessage} isMine status="pending" />);
    expect(screen.getByLabelText("Sending")).toBeInTheDocument();
  });

  it("shows a failed indicator for an own message that failed to send", () => {
    render(<MessageBubble message={baseMessage} isMine status="failed" />);
    expect(screen.getByLabelText("Failed to send")).toBeInTheDocument();
  });

  it("shows a single check for a sent-but-unread own message", () => {
    render(<MessageBubble message={baseMessage} isMine status="sent" isReadByOther={false} />);
    expect(screen.getByLabelText("Sent")).toBeInTheDocument();
  });

  it("shows a double check for a read own message", () => {
    render(<MessageBubble message={baseMessage} isMine status="sent" isReadByOther />);
    expect(screen.getByLabelText("Read")).toBeInTheDocument();
  });

  it("shows no delivery/read indicators for a message that isn't mine", () => {
    render(<MessageBubble message={baseMessage} isMine={false} status="sent" isReadByOther />);
    expect(screen.queryByLabelText("Sent")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Read")).not.toBeInTheDocument();
  });
});
