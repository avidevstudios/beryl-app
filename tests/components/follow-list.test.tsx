import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FollowList } from "@/components/follow/follow-list";
import type { FollowListPage } from "@/types/api";

// jsdom does not implement IntersectionObserver — react-intersection-observer
// (used for infinite-scroll) needs a stand-in so it doesn't throw on mount.
class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function mockFetchOnce(page: FollowListPage) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => page,
    })
  );
}

describe("FollowList", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders rows from the fetched page", async () => {
    mockFetchOnce({
      items: [
        {
          userId: "1",
          displayName: "Alex Kim",
          username: "alexkim",
          avatarUrl: null,
          hasChannel: false,
          relationship: { isSelf: false, isFollowing: true, isFriend: false, isBlocked: false, canMessage: false },
        },
      ],
      nextCursor: null,
    });

    renderWithQueryClient(<FollowList userId="owner-id" kind="followers" />);

    await waitFor(() => {
      expect(screen.getByText("Alex Kim")).toBeInTheDocument();
    });
  });

  it("shows an empty state when there are no rows", async () => {
    mockFetchOnce({ items: [], nextCursor: null });
    renderWithQueryClient(<FollowList userId="owner-id" kind="followers" />);

    await waitFor(() => {
      expect(screen.getByText("No followers yet")).toBeInTheDocument();
    });
  });

  it("filters to friends only when the Friends tab is selected", async () => {
    mockFetchOnce({
      items: [
        {
          userId: "1",
          displayName: "Friend Person",
          username: "friendperson",
          avatarUrl: null,
          hasChannel: false,
          relationship: { isSelf: false, isFollowing: true, isFriend: true, isBlocked: false, canMessage: true },
        },
        {
          userId: "2",
          displayName: "Stranger Person",
          username: "strangerperson",
          avatarUrl: null,
          hasChannel: false,
          relationship: { isSelf: false, isFollowing: false, isFriend: false, isBlocked: false, canMessage: false },
        },
      ],
      nextCursor: null,
    });

    const user = userEvent.setup();
    renderWithQueryClient(<FollowList userId="owner-id" kind="followers" />);

    await waitFor(() => {
      expect(screen.getByText("Friend Person")).toBeInTheDocument();
      expect(screen.getByText("Stranger Person")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Friends" }));

    expect(screen.getByText("Friend Person")).toBeInTheDocument();
    expect(screen.queryByText("Stranger Person")).not.toBeInTheDocument();
  });
});
