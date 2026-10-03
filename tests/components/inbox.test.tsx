import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Inbox } from "@/components/inbox/inbox";
import type { InboxItem, InboxPage } from "@/types/api";

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function item(overrides: Partial<InboxItem>): InboxItem {
  return {
    kind: "chat",
    id: "c1",
    name: "Emma Wilson",
    avatarUrl: null,
    isOnline: null,
    lastMessage: { text: "Hey, how are you?", type: "text", senderId: "u1", createdAt: new Date().toISOString(), isMine: false },
    unreadCount: 0,
    isMuted: false,
    canMessage: true,
    memberCount: null,
    otherUserId: "u1",
    updatedAt: new Date().toISOString(),
    href: "/chat/c1",
    ...overrides,
  };
}

const PAGE: InboxPage = {
  items: [
    item({ unreadCount: 2 }),
    item({
      kind: "group",
      id: "g1",
      name: "Travel Buddies",
      href: "/groups/g1",
      memberCount: 5,
      isMuted: true,
      unreadCount: 5,
      otherUserId: null,
      lastMessage: { text: null, type: "image", senderId: "u2", createdAt: new Date().toISOString(), isMine: true },
    }),
    item({
      id: "c2",
      name: "Alex Carter",
      href: "/chat/c2",
      otherUserId: "u3",
      lastMessage: { text: null, type: "text", senderId: "u3", createdAt: new Date().toISOString(), isMine: false, isDeleted: true },
    }),
  ],
  nextCursor: null,
};

let fetchMock: ReturnType<typeof vi.fn>;
let queryClient: QueryClient;

function renderInbox(ui: ReactElement = <Inbox />) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const inboxCalls = () =>
  fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/api/inbox"));

describe("Inbox (unified chats list)", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (String(url).includes("/mute") ? { isMuted: false } : PAGE),
    }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders chats and groups together with previews, badges and the mute icon", async () => {
    renderInbox();
    expect(await screen.findByText("Emma Wilson")).toBeInTheDocument();
    expect(screen.getByText("Hey, how are you?")).toBeInTheDocument();
    expect(screen.getByText("You: 📷 Photo")).toBeInTheDocument();
    expect(screen.getByText("🚫 This message was deleted")).toBeInTheDocument();
    expect(screen.getByLabelText("2 unread")).toBeInTheDocument();
    expect(screen.getByLabelText("Muted")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Travel Buddies/ })).toHaveAttribute("href", "/groups/g1");
  });

  it("switches tabs by asking the server for that filter", async () => {
    const user = userEvent.setup();
    renderInbox();
    await screen.findByText("Emma Wilson");
    expect(inboxCalls()[0]).toBe("/api/inbox?filter=all");

    await user.click(screen.getByRole("tab", { name: "Unread" }));
    await waitFor(() => expect(inboxCalls()).toContain("/api/inbox?filter=unread"));
    expect(screen.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("tab", { name: "Groups" }));
    await waitFor(() => expect(inboxCalls()).toContain("/api/inbox?filter=groups"));
  });

  it("opens on the tab it's given (e.g. /groups → Groups)", async () => {
    renderInbox(<Inbox initialFilter="groups" />);
    await screen.findByText("Emma Wilson");
    expect(inboxCalls()[0]).toBe("/api/inbox?filter=groups");
  });

  it("searches by name (debounced) via ?q=", async () => {
    const user = userEvent.setup();
    renderInbox();
    await screen.findByText("Emma Wilson");
    await user.type(screen.getByLabelText("Search chats or groups"), "travel");
    await waitFor(() => expect(inboxCalls()).toContain("/api/inbox?filter=all&q=travel"));
  });

  it("mutes and unmutes a row", async () => {
    const user = userEvent.setup();
    renderInbox();
    await screen.findByText("Emma Wilson");

    await user.click(screen.getByRole("button", { name: "Mute Emma Wilson" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/chats/c1/mute", expect.objectContaining({ method: "PUT", body: JSON.stringify({ muted: true }) }))
    );

    await user.click(screen.getByRole("button", { name: "Unmute Travel Buddies" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/groups/g1/mute", expect.objectContaining({ body: JSON.stringify({ muted: false }) }))
    );
  });

  it("shows typing… for a private chat while a typing signal is live", async () => {
    renderInbox();
    await screen.findByText("Emma Wilson");
    act(() => {
      queryClient.setQueryData(["inbox-typing"], { c1: Date.now() + 5000 });
    });
    expect(await screen.findByText("typing…")).toBeInTheDocument();
    expect(screen.queryByText("Hey, how are you?")).not.toBeInTheDocument();
  });

  it("shows a tab-specific empty state", async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ items: [], nextCursor: null }) }));
    renderInbox(<Inbox initialFilter="unread" />);
    expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
  });
});
