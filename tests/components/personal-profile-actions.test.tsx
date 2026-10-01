import { describe, it, expect, vi, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PersonalProfileActions } from "@/components/profile/personal-profile-actions";
import { FollowButton } from "@/components/follow/follow-button";
import type { PersonalProfileSummary } from "@/types/api";

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function profileWith(relationship: Partial<PersonalProfileSummary["relationship"]>): PersonalProfileSummary {
  return {
    userId: "u-john",
    name: "John",
    username: "john",
    avatarUrl: null,
    bio: null,
    isOnline: null,
    lastSeenAt: null,
    relationship: {
      isSelf: false,
      isFollowing: false,
      isFollowedBy: false,
      isFriend: false,
      isBlocked: false,
      canMessage: false,
      ...relationship,
    },
  };
}

const KEY = ["personal-profile", "u-john"] as const;

describe("PersonalProfileActions (Phase 8 profile states)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stranger: Follow, 'Not following', and no Message", () => {
    renderWithQueryClient(<PersonalProfileActions profile={profileWith({})} queryKeyToUpdate={KEY} />);
    expect(screen.getByRole("button", { name: /^Follow$/ })).toBeInTheDocument();
    expect(screen.getByText("Not following")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Message/ })).not.toBeInTheDocument();
  });

  it("they follow you: 'Follow back' and 'Follows you'", () => {
    renderWithQueryClient(<PersonalProfileActions profile={profileWith({ isFollowedBy: true })} queryKeyToUpdate={KEY} />);
    expect(screen.getByRole("button", { name: /Follow back/ })).toBeInTheDocument();
    expect(screen.getByText("Follows you")).toBeInTheDocument();
  });

  it("following (one-way): 'Following' and still no Message under the friends-only default", () => {
    renderWithQueryClient(<PersonalProfileActions profile={profileWith({ isFollowing: true })} queryKeyToUpdate={KEY} />);
    expect(screen.getByRole("button", { name: /Following/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Message/ })).not.toBeInTheDocument();
  });

  it("friends: 'Friends', the mutual-follow caption, and a Message link to the chat", () => {
    renderWithQueryClient(
      <PersonalProfileActions
        profile={profileWith({ isFollowing: true, isFollowedBy: true, isFriend: true, canMessage: true })}
        queryKeyToUpdate={KEY}
      />
    );
    expect(screen.getByRole("button", { name: /Friends/ })).toBeDisabled();
    expect(screen.getByText("Friends (mutual follow)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Message/ })).toHaveAttribute("href", "/chat/new?userId=u-john");
  });

  it("non-friend who allows messages from everyone: Follow AND Message", () => {
    renderWithQueryClient(<PersonalProfileActions profile={profileWith({ canMessage: true })} queryKeyToUpdate={KEY} />);
    expect(screen.getByRole("button", { name: /^Follow$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Message/ })).toBeInTheDocument();
  });

  it("blocked: a disabled Blocked state, the blocked caption, and no Message", () => {
    renderWithQueryClient(
      <PersonalProfileActions profile={profileWith({ isBlocked: true, canMessage: true })} queryKeyToUpdate={KEY} />
    );
    expect(screen.getByRole("button", { name: /Blocked/ })).toBeDisabled();
    expect(screen.getByText("You have blocked this user")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Message/ })).not.toBeInTheDocument();
  });

  it("renders nothing on your own profile", () => {
    const { container } = renderWithQueryClient(
      <PersonalProfileActions profile={profileWith({ isSelf: true })} queryKeyToUpdate={KEY} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("clicking Follow posts to the follow endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ isFollowing: true, isFriend: false }) });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderWithQueryClient(<PersonalProfileActions profile={profileWith({})} queryKeyToUpdate={KEY} />);

    await user.click(screen.getByRole("button", { name: /^Follow$/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/users/u-john/follow", expect.objectContaining({ method: "POST" }))
    );
  });
});

describe("FollowButton Message rule (Phase 8)", () => {
  it("offers Message to a non-friend when canMessage is true and onMessage is given", async () => {
    const onMessage = vi.fn();
    const user = userEvent.setup();
    renderWithQueryClient(
      <FollowButton
        targetUserId="u1"
        relationship={{ isSelf: false, isFollowing: false, isFriend: false, isBlocked: false, canMessage: true }}
        queryKeyToUpdate={["channel-profile", "x"]}
        onMessage={onMessage}
      />
    );
    expect(screen.getByRole("button", { name: /^Follow$/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Message/ }));
    expect(onMessage).toHaveBeenCalledTimes(1);
  });
});
