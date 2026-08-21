import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GroupList } from "@/components/group/group-list";
import type { GroupListPage } from "@/types/api";

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function mockFetchOnce(page: GroupListPage) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => page }));
}

describe("GroupList", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an empty state when the user has no groups", async () => {
    mockFetchOnce({ items: [], nextCursor: null });
    renderWithQueryClient(<GroupList />);

    await waitFor(() => {
      expect(screen.getByText("No groups yet")).toBeInTheDocument();
    });
  });

  it("renders a group row with its name, member preview, and unread badge", async () => {
    mockFetchOnce({
      items: [
        {
          groupId: "group-1",
          name: "Trip Planning",
          avatarUrl: null,
          memberCount: 4,
          lastMessage: {
            text: "Let's meet at 9",
            type: "text",
            senderId: "u1",
            createdAt: new Date().toISOString(),
            isMine: false,
          },
          unreadCount: 3,
          updatedAt: new Date().toISOString(),
        },
      ],
      nextCursor: null,
    });
    renderWithQueryClient(<GroupList />);

    await waitFor(() => {
      expect(screen.getByText("Trip Planning")).toBeInTheDocument();
      expect(screen.getByText("Let's meet at 9")).toBeInTheDocument();
      expect(screen.getByText("3")).toBeInTheDocument();
    });
  });

  it("shows a retry action when loading fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: { message: "boom" } }) })
    );
    renderWithQueryClient(<GroupList />);

    await waitFor(() => {
      expect(screen.getByText("Couldn't load your groups")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });
  });
});
