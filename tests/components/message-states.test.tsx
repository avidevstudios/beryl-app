import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MessageBubble } from "@/components/chat/message-bubble";
import { getDeliveryState } from "@/lib/message-actions";

const base = { text: "Hello there", createdAt: new Date().toISOString() };
const ME = "me";

describe("tick states on my bubbles", () => {
  it("sending → clock", () => {
    render(<MessageBubble message={base} isMine status="pending" />);
    expect(screen.getByLabelText("Sending")).toBeInTheDocument();
  });

  it("sent → single tick", () => {
    render(<MessageBubble message={base} isMine status="sent" deliveryState="sent" />);
    expect(screen.getByLabelText("Sent")).toBeInTheDocument();
  });

  // D-1: read is two bolder checks, not a blue one (DESIGN_SPEC.md section 8: state is never carried by colour alone).
  it("delivered → regular double tick", () => {
    render(<MessageBubble message={base} isMine status="sent" deliveryState="delivered" />);
    const tick = screen.getByLabelText("Delivered");
    expect(tick).toBeInTheDocument();
    expect(tick.getAttribute("class")).not.toContain("[stroke-width:2.75]");
  });

  it("read → bolder double tick", () => {
    render(<MessageBubble message={base} isMine status="sent" deliveryState="read" />);
    const tick = screen.getByLabelText("Read");
    expect(tick.getAttribute("class")).toContain("[stroke-width:2.75]");
    expect(tick.getAttribute("class")).not.toContain("text-sky-300");
  });

  it("no ticks on other people's bubbles", () => {
    render(<MessageBubble message={base} isMine={false} status="sent" deliveryState="read" />);
    expect(screen.queryByLabelText("Read")).not.toBeInTheDocument();
  });
});

describe("getDeliveryState", () => {
  const m = (deliveredTo: string[], readBy: string[]) => ({ senderId: ME, deliveredTo: [ME, ...deliveredTo], readBy: [ME, ...readBy] });

  it("private chat: sent → delivered → read", () => {
    expect(getDeliveryState(m([], []), ["bob"])).toBe("sent");
    expect(getDeliveryState(m(["bob"], []), ["bob"])).toBe("delivered");
    expect(getDeliveryState(m(["bob"], ["bob"]), ["bob"])).toBe("read");
  });

  it("group: needs every other member, and ignores the sender in the member list", () => {
    const members = [ME, "bob", "cat"];
    expect(getDeliveryState(m(["bob"], []), members)).toBe("sent");
    expect(getDeliveryState(m(["bob", "cat"], ["bob"]), members)).toBe("delivered");
    expect(getDeliveryState(m(["bob", "cat"], ["bob", "cat"]), members)).toBe("read");
  });

  it("reading implies delivery even without a delivery record", () => {
    expect(getDeliveryState({ senderId: ME, deliveredTo: [ME], readBy: [ME, "bob"] }, ["bob"])).toBe("read");
  });
});

describe("message states", () => {
  it("shows the deleted placeholder instead of content", () => {
    render(<MessageBubble message={{ ...base, text: null, isDeleted: true }} isMine={false} status="sent" />);
    expect(screen.getByText("This message was deleted")).toBeInTheDocument();
    expect(screen.queryByText("Hello there")).not.toBeInTheDocument();
  });

  it("labels edited and forwarded messages", () => {
    render(
      <MessageBubble message={{ ...base, editedAt: new Date().toISOString(), isForwarded: true }} isMine={false} status="sent" />
    );
    expect(screen.getByText("(edited)")).toBeInTheDocument();
    expect(screen.getByText("Forwarded")).toBeInTheDocument();
  });

  it("quotes the original above a reply, or says it was deleted", () => {
    const { rerender } = render(
      <MessageBubble
        message={{ ...base, replyTo: { messageId: "x", senderId: "bob", type: "image", text: null, isDeleted: false } }}
        isMine={false}
        status="sent"
        replySenderName="Bob"
      />
    );
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("📷 Photo")).toBeInTheDocument();

    rerender(
      <MessageBubble
        message={{ ...base, replyTo: { messageId: "x", senderId: null, type: null, text: null, isDeleted: true } }}
        isMine={false}
        status="sent"
      />
    );
    expect(screen.getByText("Original message was deleted")).toBeInTheDocument();
  });

  it("shows reaction counts and who reacted on tap", () => {
    render(
      <MessageBubble
        message={{
          ...base,
          reactions: [
            { userId: "bob", emoji: "❤️" },
            { userId: "cat", emoji: "❤️" },
            { userId: "dan", emoji: "😂" },
          ],
        }}
        isMine={false}
        status="sent"
        reactionUserName={(id) => ({ bob: "Bob", cat: "Cat", dan: "Dan" })[id] ?? id}
      />
    );
    const hearts = screen.getByRole("button", { name: /❤️ 2/ });
    expect(hearts).toHaveAttribute("title", "Bob, Cat");
    fireEvent.click(hearts);
    expect(screen.getByRole("list", { name: "Reacted with ❤️" })).toHaveTextContent("Bob");
    expect(screen.getByRole("list", { name: "Reacted with ❤️" })).toHaveTextContent("Cat");
  });
});
