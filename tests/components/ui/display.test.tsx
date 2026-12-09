import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Avatar } from "@/components/ui/avatar";
import { Badge, CountBadge, DotBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { ToastProvider, useToast } from "@/components/ui/toast";

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  default: (props: Record<string, unknown>) => <img {...(props as object)} />,
}));

describe("Avatar", () => {
  it("shows initials with the person's name as its label, and a labelled presence dot", () => {
    render(<Avatar name="Ada Okafor" online />);
    expect(screen.getByRole("img", { name: "Ada Okafor" })).toHaveTextContent("AO");
    // Phase UI: the presence dot is teal.
    expect(screen.getByRole("img", { name: "Online" })).toHaveClass("bg-accent");
  });

  it("uses the photo when there is one", () => {
    render(<Avatar name="Ada" src="https://res.cloudinary.com/x/a.jpg" size="lg" />);
    expect(screen.getByAltText("Ada")).toHaveAttribute("width", "48");
  });
});

describe("Badges", () => {
  it("CountBadge renders nothing for 0, caps at 99+, and carries a label", () => {
    const { container, rerender } = render(<CountBadge count={0} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<CountBadge count={120} label="120 unread" />);
    expect(screen.getByLabelText("120 unread")).toHaveTextContent("99+");
    expect(screen.getByLabelText("120 unread")).toHaveClass("bg-accent", "text-on-accent");
    rerender(<CountBadge count={3} muted label="3 unread" />);
    expect(screen.getByLabelText("3 unread")).toHaveClass("bg-surface-raised", "text-text");
  });

  it("status badges always carry a word", () => {
    render(<Badge tone="success">Confirmed</Badge>);
    expect(screen.getByText("Confirmed")).toHaveClass("text-success");
  });

  it("a dot is labelled when it means something, hidden when decorative", () => {
    const { rerender, container } = render(<DotBadge label="Unread" />);
    expect(screen.getByRole("img", { name: "Unread" })).toBeInTheDocument();
    rerender(<DotBadge />);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});

describe("ListRow", () => {
  it("is a link when given href, marked current when selected", () => {
    render(<ListRow href="/chat/1" title="Ada Okafor" subtitle="See you at 7" meta="9:41" selected />);
    const link = screen.getByRole("link", { name: /Ada Okafor/ });
    expect(link).toHaveAttribute("href", "/chat/1");
    expect(link).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("9:41")).toHaveClass("text-xs");
  });

  it("is a keyboard-operable button when given onClick, with the action as its own tab stop", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ListRow onClick={onClick} title="Weekend crew" action={<button type="button">Mute</button>} />);
    await user.tab();
    expect(screen.getByRole("button", { name: /Weekend crew/ })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
    await user.tab();
    expect(screen.getByRole("button", { name: "Mute" })).toHaveFocus();
  });
});

describe("Card, Notice, EmptyState, Skeleton", () => {
  it("Card is a solid surface, never glass", () => {
    render(<Card data-testid="card">Body</Card>);
    expect(screen.getByTestId("card")).toHaveClass("bg-surface", "rounded-card");
    expect(screen.getByTestId("card")).not.toHaveClass("glass");
  });

  it("a warning notice uses the amber border and icon (Phase UI caution note)", () => {
    const { container } = render(<Notice tone="warning">Sepolia testnet only.</Notice>);
    expect(container.firstChild).toHaveClass("border-warning/30", "bg-warning/8");
    expect(container.querySelector("svg")).toHaveClass("text-warning");
    expect(screen.getByText("Sepolia testnet only.")).toBeInTheDocument();
  });

  it("EmptyState shows a title, one line and a verb button", () => {
    render(<EmptyState title="No chats yet" description="Search for someone to start." action={<button type="button">Search</button>} titleAs="h2" />);
    expect(screen.getByRole("heading", { name: "No chats yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });

  it("SkeletonList announces loading once and hides its blocks", () => {
    render(<SkeletonList rows={3} label="Loading chats" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading chats");
  });
});

describe("Dialog as a sheet", () => {
  function Harness({ role }: { role?: "dialog" | "alertdialog" }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Leave group
        </button>
        {open && (
          <Dialog title="Leave Weekend crew?" description="You can join again with an invite link." role={role} onClose={() => setOpen(false)}>
            <button type="button">Leave group</button>
          </Dialog>
        )}
      </>
    );
  }

  it("has a name and description, and closes on a backdrop click with focus back on the opener", async () => {
    const user = userEvent.setup();
    render(<Harness role="alertdialog" />);
    const opener = screen.getByRole("button", { name: "Leave group" });
    await user.click(opener);
    const dialog = screen.getByRole("alertdialog", { name: "Leave Weekend crew?" });
    expect(dialog).toHaveAccessibleDescription("You can join again with an invite link.");
    expect(dialog).not.toHaveClass("glass");

    await user.click(dialog.parentElement as HTMLElement);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("the close button is a 44 px labelled icon button", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Leave group" }));
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("h-11", "w-11");
  });
});

describe("Toast", () => {
  afterEach(() => vi.useRealTimers());

  function Trigger({ tone }: { tone?: "info" | "success" | "error" }) {
    const { toast } = useToast();
    return (
      <button type="button" onClick={() => toast({ title: tone === "error" ? "Couldn't copy the link." : "Link copied", tone })}>
        Copy
      </button>
    );
  }

  it("announces a status, goes away on its own and can be dismissed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider>
        <Trigger tone="success" />
      </ToastProvider>
    );
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(screen.getByRole("status")).toHaveTextContent("Link copied");
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.queryByText("Link copied")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy" }));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Link copied")).not.toBeInTheDocument();
  });

  it("errors are alerts and stay until dismissed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider>
        <Trigger tone="error" />
      </ToastProvider>
    );
    await user.click(screen.getByRole("button", { name: "Copy" }));
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't copy the link.");
  });
});
