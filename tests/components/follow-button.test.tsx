import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FollowButton } from "@/components/follow/follow-button";
import type { ChannelProfileSummary } from "@/types/api";

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const baseRelationship: NonNullable<ChannelProfileSummary["relationship"]> = {
  isSelf: false,
  isFollowing: false,
  isFriend: false,
  isBlocked: false,
  canMessage: false,
};

describe("FollowButton", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ isFollowing: true }),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a Follow button for a stranger and posts to the follow endpoint on click", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(
      <FollowButton targetUserId="507f1f77bcf86cd799439011" relationship={baseRelationship} queryKeyToUpdate={["test-key"]} />
    );

    const button = screen.getByRole("button", { name: /follow/i });
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/users/507f1f77bcf86cd799439011/follow",
        expect.objectContaining({ method: "POST", credentials: "include" })
      );
    });
  });

  it("renders nothing when viewing your own profile", () => {
    renderWithQueryClient(
      <FollowButton
        targetUserId="507f1f77bcf86cd799439011"
        relationship={{ ...baseRelationship, isSelf: true }}
        queryKeyToUpdate={["test-key"]}
      />
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a disabled Blocked state and never calls fetch when blocked", async () => {
    renderWithQueryClient(
      <FollowButton
        targetUserId="507f1f77bcf86cd799439011"
        relationship={{ ...baseRelationship, isBlocked: true }}
        queryKeyToUpdate={["test-key"]}
      />
    );
    const button = screen.getByRole("button", { name: /blocked/i });
    expect(button).toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("shows Friends + Message when friendship allows messaging, and calls onMessage when clicked", async () => {
    const user = userEvent.setup();
    const onMessage = vi.fn();
    renderWithQueryClient(
      <FollowButton
        targetUserId="507f1f77bcf86cd799439011"
        relationship={{ ...baseRelationship, isFriend: true, canMessage: true }}
        queryKeyToUpdate={["test-key"]}
        onMessage={onMessage}
      />
    );

    expect(screen.getByRole("button", { name: /friends/i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /message/i }));
    expect(onMessage).toHaveBeenCalledTimes(1);
  });
});
