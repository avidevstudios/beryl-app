import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChatList } from "@/components/chat/chat-list";
import type { ChatListPage } from "@/types/api";

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function mockFetchOnce(page: ChatListPage) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => page })
  );
}

describe("ChatList", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an empty state when there are no chats", async () => {
    mockFetchOnce({ items: [], nextCursor: null });
    renderWithQueryClient(<ChatList />);

    await waitFor(() => {
      expect(screen.getByText("No chats yet")).toBeInTheDocument();
    });
  });

  it("renders a chat row with the other user's name and last message preview", async () => {
    mockFetchOnce({
      items: [
        {
          chatId: "chat-1",
          otherUser: { userId: "u1", name: "Jamie Fox", username: "jamie", avatarUrl: null, isOnline: true, lastSeenAt: null },
          lastMessage: { text: "See you soon", type: "text", senderId: "u1", createdAt: new Date().toISOString(), isMine: false },
          unreadCount: 2,
          canMessage: true,
          updatedAt: new Date().toISOString(),
        },
      ],
      nextCursor: null,
    });
    renderWithQueryClient(<ChatList />);

    await waitFor(() => {
      expect(screen.getByText("Jamie Fox")).toBeInTheDocument();
      expect(screen.getByText("See you soon")).toBeInTheDocument();
      expect(screen.getByText("2")).toBeInTheDocument();
    });
  });

  it("prefixes the preview with 'You: ' when the last message was sent by the viewer", async () => {
    mockFetchOnce({
      items: [
        {
          chatId: "chat-2",
          otherUser: { userId: "u2", name: "Alex Rivera", username: "alex", avatarUrl: null, isOnline: false, lastSeenAt: null },
          lastMessage: { text: "Sounds good", type: "text", senderId: "me", createdAt: new Date().toISOString(), isMine: true },
          unreadCount: 0,
          canMessage: true,
          updatedAt: new Date().toISOString(),
        },
      ],
      nextCursor: null,
    });
    renderWithQueryClient(<ChatList />);

    await waitFor(() => {
      expect(screen.getByText("You: Sounds good")).toBeInTheDocument();
    });
  });
});
