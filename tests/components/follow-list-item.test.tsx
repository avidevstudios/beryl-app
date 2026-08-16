import { describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FollowListItem } from "@/components/follow/follow-list-item";
import type { FollowListItem as FollowListItemType } from "@/types/api";

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const baseItem: FollowListItemType = {
  userId: "507f1f77bcf86cd799439011",
  displayName: "Jordan Rivera",
  username: "jordan",
  avatarUrl: null,
  hasChannel: false,
  relationship: { isSelf: false, isFollowing: false, isFriend: false, isBlocked: false, canMessage: false },
};

describe("FollowListItem", () => {
  it("links to the personal profile when the row has no channel", () => {
    renderWithQueryClient(<FollowListItem item={baseItem} listQueryKey={["followers", "owner"]} />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/u/507f1f77bcf86cd799439011");
  });

  it("links to the channel profile when the row has a channel, using the channel username", () => {
    renderWithQueryClient(
      <FollowListItem
        item={{ ...baseItem, hasChannel: true, username: "channel_handle" }}
        listQueryKey={["followers", "owner"]}
      />
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/channel/channel_handle");
  });

  it("renders the FollowButton for another user", () => {
    renderWithQueryClient(<FollowListItem item={baseItem} listQueryKey={["followers", "owner"]} />);
    expect(screen.getByRole("button", { name: /follow/i })).toBeInTheDocument();
  });

  it("hides the FollowButton entirely for a row representing the viewer themselves", () => {
    renderWithQueryClient(
      <FollowListItem
        item={{ ...baseItem, relationship: { ...baseItem.relationship, isSelf: true } }}
        listQueryKey={["followers", "owner"]}
      />
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
