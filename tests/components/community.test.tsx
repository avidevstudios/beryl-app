import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { RichText } from "@/components/community/rich-text";
import { PostCard } from "@/components/community/post-card";
import { PostComposer } from "@/components/community/post-composer";
import { JoinButton } from "@/components/community/join-button";
import { CommunityHome } from "@/components/community/community-home";
import { CommunityManage } from "@/components/community/community-manage";
import { ToastProvider } from "@/components/ui/toast";
import { extractMentions, slugifyCommunityName } from "@/lib/community-config";
import { isFocusedScreen, isImmersiveScreen } from "@/components/nav/nav-config";
import type { CommunityItem, CommunityPostItem } from "@/types/api";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => "/channels/community" }));

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(routes: Record<string, unknown>) {
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    return { ok: true, status: 200, json: async () => (key in routes ? routes[key] : { ok: true }) };
  });
  vi.stubGlobal("fetch", fetchMock);
}
const calls = (method: string, url: string) => fetchMock.mock.calls.filter(([u, init]) => u === url && (init?.method ?? "GET") === method);
const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

const community = (overrides: Partial<CommunityItem> = {}, viewer: Partial<CommunityItem["viewer"]> = {}): CommunityItem => ({
  communityId: "c".repeat(24),
  slug: "lagos-runners",
  name: "Lagos Runners",
  description: "Saturday long runs",
  topic: "sports",
  topicLabel: "Sports",
  bannerUrl: null,
  avatarUrl: null,
  rules: [{ title: "Be kind", details: "No insults" }, { title: "Stay on topic", details: null }],
  joinType: "open",
  memberCount: 12,
  postCount: 3,
  createdAt: new Date("2026-01-01").toISOString(),
  viewer: { role: null, status: null, muted: false, canRead: true, canPost: false, canModerate: false, isOwner: false, ...viewer },
  ...overrides,
});

const post = (overrides: Partial<CommunityPostItem> = {}): CommunityPostItem => ({
  postId: "p".repeat(24),
  entryId: "p".repeat(24),
  community: { communityId: "c".repeat(24), slug: "lagos-runners", name: "Lagos Runners", avatarUrl: null },
  author: { userId: "a".repeat(24), name: "Ada Okafor", username: "ada", avatarUrl: null },
  text: "Long run on Saturday, meet at 6",
  media: null,
  mentions: [],
  createdAt: new Date().toISOString(),
  replyCount: 2,
  likeCount: 5,
  repostCount: 1,
  likedByMe: false,
  repostedByMe: false,
  bookmarkedByMe: false,
  isMine: false,
  canModerate: false,
  canInteract: true,
  isPinned: false,
  parentId: null,
  replyingTo: null,
  deleted: null,
  repostedBy: null,
  depth: 0,
  ...overrides,
});

beforeEach(() => {
  stubFetch({});
  push.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("RichText and helpers", () => {
  it("links http(s) URLs and resolved @mentions; nothing else becomes a link", () => {
    render(
      <RichText
        text={"See https://example.com/runs. Thanks @ada and @ghost! javascript:alert(1) <b>x</b>"}
        mentions={[{ userId: "u1", username: "ada" }]}
      />
    );
    expect(screen.getByRole("link", { name: "example.com/runs" })).toHaveAttribute("href", "https://example.com/runs");
    expect(screen.getByRole("link", { name: "example.com/runs" })).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    expect(screen.getByRole("link", { name: "@ada" })).toHaveAttribute("href", "/u/u1");
    expect(screen.queryByRole("link", { name: "@ghost" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText(/<b>x<\/b>/)).toBeInTheDocument(); // shown as text, never as markup
  });

  it("finds mentions and makes slugs", () => {
    expect(extractMentions("hi @ada, @bo.b. and email a@b.com @ada")).toEqual(["ada", "bo.b"]);
    expect(slugifyCommunityName("Lagos Runners!")).toBe("lagos-runners");
    expect(slugifyCommunityName("Café Société")).toBe("cafe-societe");
  });

  it("community screens are ordinary pages; a post, manage and create are focused screens", () => {
    expect(isImmersiveScreen("/channels/community")).toBe(false);
    expect(isImmersiveScreen("/channels/c/lagos-runners")).toBe(false);
    expect(isImmersiveScreen("/channels")).toBe(true);
    expect(isFocusedScreen("/channels/c/lagos-runners/post/abc")).toBe(true);
    expect(isFocusedScreen("/channels/c/lagos-runners/manage")).toBe(true);
    expect(isFocusedScreen("/channels/community/new")).toBe(true);
    expect(isFocusedScreen("/channels/c/lagos-runners")).toBe(false);
  });
});

describe("PostCard", () => {
  it("shows the post with labelled actions; like and bookmark call the API", async () => {
    stubFetch({ [`POST /api/community-posts/${"p".repeat(24)}/like`]: { on: true, likeCount: 6 } });
    withClient(<PostCard post={post()} />);
    const card = screen.getByRole("article", { name: "Post by Ada Okafor" });
    expect(within(card).getByText("Long run on Saturday, meet at 6")).toBeInTheDocument();
    for (const button of within(card).getAllByRole("button")) expect(button).toHaveAccessibleName();
    expect(within(card).getByRole("button", { name: "Reply, 2 replies" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Repost, 1 reposts" })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Like, 5 likes" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Unlike, 6 likes" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(within(card).getByRole("button", { name: "Bookmark" }));
    await waitFor(() => expect(calls("POST", `/api/community-posts/${"p".repeat(24)}/bookmark`)).toHaveLength(1));
  });

  it("non-members can read but not act", () => {
    withClient(<PostCard post={post({ canInteract: false })} />);
    expect(screen.getByRole("button", { name: "Like, 5 likes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reply, 2 replies" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Share" })).toBeEnabled();
  });

  it("my post: Delete needs a confirm step", async () => {
    const user = userEvent.setup();
    withClient(<PostCard post={post({ isMine: true })} />);
    await user.click(screen.getByRole("button", { name: "More options for Ada Okafor's post" }));
    expect(screen.queryByRole("menuitem", { name: "Report post" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Delete post" }));
    expect(screen.getByRole("alertdialog", { name: "Delete this post?" })).toBeInTheDocument();
    expect(calls("DELETE", `/api/community-posts/${"p".repeat(24)}`)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await waitFor(() => expect(calls("DELETE", `/api/community-posts/${"p".repeat(24)}`)).toHaveLength(1));
  });

  it("moderators get Pin, Remove and Ban; members get Report and Block", async () => {
    const user = userEvent.setup();
    const { unmount } = withClient(<PostCard post={post({ canModerate: true })} />);
    await user.click(screen.getByRole("button", { name: /More options/ }));
    for (const name of ["Pin to the top", "Remove post", "Ban @ada", "Report post", "Block @ada"]) expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Pin to the top" }));
    await waitFor(() => expect(calls("PUT", `/api/communities/${"c".repeat(24)}/pin`)).toHaveLength(1));
    unmount();

    withClient(<PostCard post={post()} />);
    await user.click(screen.getByRole("button", { name: /More options/ }));
    expect(screen.queryByRole("menuitem", { name: "Remove post" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Report post" }));
    await user.click(screen.getByRole("radio", { name: "Spam or scam" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(calls("POST", `/api/community-posts/${"p".repeat(24)}/report`)).toHaveLength(1));
  });

  it("shows reposts, pins and placeholders", () => {
    const { unmount } = withClient(<PostCard post={post({ repostedBy: { name: "Bo", username: "bo" }, isPinned: true })} showCommunity />);
    expect(screen.getByText(/Bo reposted/)).toBeInTheDocument();
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lagos Runners" })).toHaveAttribute("href", "/channels/c/lagos-runners");
    unmount();
    withClient(<PostCard post={post({ deleted: "moderator", text: null })} />);
    expect(screen.getByText("This post was removed by a moderator.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("PostComposer", () => {
  it("counts characters, blocks over 1000, and posts a reply", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    stubFetch({ [`POST /api/communities/${"c".repeat(24)}/posts`]: { post: post() } });
    withClient(<PostComposer communityId={"c".repeat(24)} communityName="Lagos Runners" replyTo={{ postId: "p".repeat(24), username: "ada", text: "hi" }} onClose={onClose} />);
    const box = screen.getByLabelText("Your reply");
    const submit = screen.getByRole("button", { name: "Reply" });
    expect(submit).toBeDisabled();
    fireEvent.change(box, { target: { value: "x".repeat(1001) } });
    expect(screen.getByText("1001/1000")).toHaveClass("text-danger");
    expect(submit).toBeDisabled();
    fireEvent.change(box, { target: { value: "  See you there  " } });
    expect(screen.getByText("13/1000")).toBeInTheDocument(); // trimmed
    await user.click(submit);
    await waitFor(() => expect(calls("POST", `/api/communities/${"c".repeat(24)}/posts`)).toHaveLength(1));
    expect(JSON.parse(calls("POST", `/api/communities/${"c".repeat(24)}/posts`)[0]![1].body as string)).toEqual({ text: "See you there", parentId: "p".repeat(24) });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("won't take a video with photos, or more than 4 photos", () => {
    withClient(<PostComposer communityId={"c".repeat(24)} communityName="Lagos Runners" onClose={() => {}} />);
    const input = screen.getByLabelText("Photos or video", { selector: "input" });
    const file = (name: string, type: string) => new File(["x"], name, { type });
    fireEvent.change(input, { target: { files: [file("a.jpg", "image/jpeg"), file("v.mp4", "video/mp4")] } });
    expect(screen.getByRole("alert")).toHaveTextContent("up to 4 photos or 1 video");
  });
});

describe("JoinButton", () => {
  it("shows the rules and joins only after agreeing; Joined leaves after confirming", async () => {
    const user = userEvent.setup();
    stubFetch({ [`POST /api/communities/${"c".repeat(24)}/join`]: { status: "active" } });
    const { unmount } = withClient(<JoinButton community={community()} />);
    await user.click(screen.getByRole("button", { name: "Join" }));
    const dialog = screen.getByRole("dialog", { name: "Join Lagos Runners" });
    expect(within(dialog).getByText("Be kind")).toBeInTheDocument();
    expect(within(dialog).getByText("Stay on topic")).toBeInTheDocument();
    expect(calls("POST", `/api/communities/${"c".repeat(24)}/join`)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Agree and join" }));
    await waitFor(() => expect(calls("POST", `/api/communities/${"c".repeat(24)}/join`)).toHaveLength(1));
    expect(JSON.parse(calls("POST", `/api/communities/${"c".repeat(24)}/join`)[0]![1].body as string)).toEqual({ acceptRules: true });
    unmount();

    withClient(<JoinButton community={community({}, { status: "active", role: "member", canPost: true })} />);
    await user.click(screen.getByRole("button", { name: "Joined Lagos Runners. Leave" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(calls("POST", `/api/communities/${"c".repeat(24)}/leave`)).toHaveLength(1));
  });

  it("request-to-join says so; the owner sees no button", () => {
    const { unmount } = withClient(<JoinButton community={community({ joinType: "request" })} />);
    expect(screen.getByRole("button", { name: "Ask to join" })).toBeInTheDocument();
    unmount();
    const { container } = withClient(<JoinButton community={community({}, { isOwner: true, role: "owner", status: "active" })} />);
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("CommunityHome", () => {
  it("someone in no communities lands on Discover with search, topics and suggestions", async () => {
    stubFetch({
      "GET /api/communities/mine": { items: [] },
      "GET /api/communities/suggested": { items: [community({ name: "Abuja Cyclists", slug: "abuja-cyclists" })] },
    });
    withClient(<CommunityHome />);
    expect(await screen.findByRole("heading", { name: "Find your people" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search communities" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Sports" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Abuja Cyclists/ })).toHaveAttribute("href", "/channels/c/abuja-cyclists");
    expect(screen.getByRole("tab", { name: "Discover" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: "Community" })).toHaveAttribute("aria-current", "page");
  });

  it("members see their feed first, Latest or Top", async () => {
    stubFetch({
      "GET /api/communities/mine": { items: [community({}, { status: "active", role: "member", canPost: true })] },
      "GET /api/communities/feed?sort=latest": { items: [post()], nextCursor: null },
      "GET /api/communities/feed?sort=top": { items: [post({ postId: "q".repeat(24), entryId: "q".repeat(24), text: "Top one" })], nextCursor: null },
    });
    withClient(<CommunityHome />);
    expect(await screen.findByText("Long run on Saturday, meet at 6")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Top" }));
    expect(await screen.findByText("Top one")).toBeInTheDocument();
  });
});

describe("CommunityManage", () => {
  it("moderators get requests, reports, members and bans; only the owner gets Settings", async () => {
    const user = userEvent.setup();
    const id = "c".repeat(24);
    stubFetch({
      [`GET /api/communities/${id}/requests`]: {
        items: [{ userId: "b".repeat(24), name: "Bo", username: "bo", avatarUrl: null, role: "member", status: "pending", since: new Date().toISOString() }],
      },
    });
    const { unmount } = withClient(<CommunityManage community={community({ joinType: "request" }, { canModerate: true, role: "moderator", status: "active" })} />);
    expect(screen.queryByRole("tab", { name: "Settings" })).not.toBeInTheDocument();
    for (const name of ["Requests", "Reports", "Members", "Banned"]) expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Approve Bo" }));
    await waitFor(() => expect(calls("POST", `/api/communities/${id}/requests/${"b".repeat(24)}`)).toHaveLength(1));
    unmount();

    withClient(<CommunityManage community={community({}, { canModerate: true, isOwner: true, role: "owner", status: "active" })} initialTab="settings" />);
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: "Delete community" }));
    expect(screen.getByRole("alertdialog", { name: "Delete Lagos Runners?" })).toBeInTheDocument();
  });
});
