import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { FeedScroller } from "@/components/channels/feed/feed-scroller";
import { ShareSheet } from "@/components/channels/feed/share-sheet";
import { PostMenu } from "@/components/channels/feed/post-menu";
import { feedSound } from "@/components/channels/feed/feed-sound";
import { classifyGesture } from "@/components/channels/feed/gestures";
import { VideoComments } from "@/components/channels/video-comments";
import { VideoGrid } from "@/components/channels/video-grid";
import { ToastProvider } from "@/components/ui/toast";
import { VIEW_AFTER_SECONDS, formatCompactCount, videoPosterUrl } from "@/lib/channel-config";
import type { VideoCommentItem, VideoPost } from "@/types/api";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// jsdom has no PointerEvent; React's onPointerDown/Up listen for these.
class TestPointerEvent extends MouseEvent {}
Object.defineProperty(window, "PointerEvent", { value: TestPointerEvent, configurable: true });

const post = (id: string, overrides: Partial<VideoPost> = {}): VideoPost => ({
  videoId: id,
  kind: "video",
  channel: { userId: "u1", username: "ann", displayName: "Ann TV", avatarUrl: null },
  url: `https://res.cloudinary.com/x/video/upload/v1/${id}.mp4`,
  photos: [],
  posterUrl: `https://res.cloudinary.com/x/video/upload/so_0/v1/${id}.jpg`,
  width: 720,
  height: 1280,
  durationSeconds: 30,
  caption: `caption ${id}`,
  createdAt: new Date().toISOString(),
  likeCount: 2,
  commentCount: 1,
  viewCount: 5,
  shareCount: 3,
  likedByMe: false,
  isMine: false,
  followingChannel: false,
  ...overrides,
});

const photoPost = (id: string, count: number, overrides: Partial<VideoPost> = {}) => {
  const photos = Array.from({ length: count }, (_, i) => ({ url: `https://res.cloudinary.com/x/image/upload/v1/${id}-${i}.jpg`, width: 1080, height: 1350 }));
  return post(id, { kind: "photos", photos, url: photos[0]!.url, posterUrl: photos[0]!.url, durationSeconds: null, ...overrides });
};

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

// Which video elements are playing, by src.
let playing = new Set<string>();
let playImpl: (el: HTMLMediaElement) => Promise<void>;

beforeEach(() => {
  stubFetch({});
  push.mockReset();
  feedSound.reset();
  window.sessionStorage.clear();
  playing = new Set();
  playImpl = async () => {};
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    playing.add(this.getAttribute("src") ?? "");
    return playImpl(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    playing.delete(this.getAttribute("src") ?? "");
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderFeed(posts: VideoPost[], props: { startIndex?: number; onRemoved?: (id: string) => void } = {}) {
  const utils = withClient(<FeedScroller label="Explore posts" posts={posts} startIndex={props.startIndex} onRemoved={props.onRemoved ?? (() => {})} />);
  const scroller = screen.getByTestId("feed-scroller");
  Object.defineProperty(scroller, "clientHeight", { value: 800, configurable: true });
  return { ...utils, scroller };
}

function scrollTo(scroller: HTMLElement, index: number) {
  scroller.scrollTop = index * 800;
  fireEvent.scroll(scroller);
}

function swipe(el: HTMLElement, dx: number, dy = 0) {
  fireEvent.pointerDown(el, { clientX: 200, clientY: 400 });
  fireEvent.pointerUp(el, { clientX: 200 + dx, clientY: 400 + dy });
}

const mediaOf = (id: string) => within(screen.getByTestId(`post-${id}`)).getByTestId("post-media");

describe("feed: only the visible post plays", () => {
  it("plays the first post on open with sound, pauses it when the next one scrolls in, and keeps only nearby players mounted", async () => {
    const posts = ["v1", "v2", "v3", "v4", "v5"].map((id) => post(id));
    const { scroller } = renderFeed(posts);

    await waitFor(() => expect(playing).toEqual(new Set([posts[0]!.url])));
    const first = within(screen.getByTestId("post-v1")).getByTestId("feed-video") as HTMLVideoElement;
    expect(first.muted).toBe(false);
    expect(first.loop).toBe(true);
    // The next post loads ahead; posts further away aren't mounted at all.
    expect(within(screen.getByTestId("post-v2")).getByTestId("feed-video")).toHaveAttribute("preload", "auto");
    expect(screen.queryByTestId("post-v3")).not.toBeInTheDocument();

    scrollTo(scroller, 1);
    await waitFor(() => expect(playing).toEqual(new Set([posts[1]!.url])));
    expect(screen.getByTestId("post-v3")).toBeInTheDocument();
    expect(screen.queryByTestId("post-v5")).not.toBeInTheDocument();
  });

  it("arrow keys move between posts", async () => {
    const posts = ["v1", "v2", "v3"].map((id) => post(id));
    renderFeed(posts);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await waitFor(() => expect(playing).toEqual(new Set([posts[1]!.url])));
    fireEvent.keyDown(window, { key: "ArrowUp" });
    await waitFor(() => expect(playing).toEqual(new Set([posts[0]!.url])));
    expect(screen.getByRole("button", { name: "Previous post" })).toBeDisabled();
  });

  it("opens at the post it's given", async () => {
    const posts = ["v1", "v2", "v3"].map((id) => post(id));
    renderFeed(posts, { startIndex: 2 });
    await waitFor(() => expect(playing).toEqual(new Set([posts[2]!.url])));
  });

  it("a tap pauses and plays; a double tap likes with a heart and doesn't pause", async () => {
    stubFetch({ "POST /api/videos/v1/like": { liked: true, likeCount: 3 } });
    renderFeed([post("v1")]);
    await waitFor(() => expect(playing.size).toBe(1));
    swipe(mediaOf("v1"), 0);
    await waitFor(() => expect(playing.size).toBe(0));
    swipe(mediaOf("v1"), 0);
    await waitFor(() => expect(playing.size).toBe(1));

    swipe(mediaOf("v1"), 0);
    swipe(mediaOf("v1"), 0);
    await waitFor(() => expect(calls("POST", "/api/videos/v1/like")).toHaveLength(1));
    expect(screen.getByRole("button", { name: /^Unlike, 3 likes/ })).toHaveAttribute("aria-pressed", "true");
    await new Promise((r) => setTimeout(r, 350));
    expect(playing.size).toBe(1);
  });
});

describe("feed: sound", () => {
  it("when the browser refuses sound, plays muted and offers Tap for sound; the choice lasts for the session", async () => {
    playImpl = async (el) => {
      if (!el.muted) throw new DOMException("no gesture", "NotAllowedError");
    };
    renderFeed([post("v1")]);
    const button = await screen.findByRole("button", { name: "Tap for sound" });
    const video = within(screen.getByTestId("post-v1")).getByTestId("feed-video") as HTMLVideoElement;
    expect(video.muted).toBe(true);

    playImpl = async () => {};
    fireEvent.click(button);
    await waitFor(() => expect(video.muted).toBe(false));
    expect(screen.queryByRole("button", { name: "Tap for sound" })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("beryl-feed-muted")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Turn sound off" }));
    expect(video.muted).toBe(true);
    expect(window.sessionStorage.getItem("beryl-feed-muted")).toBe("1");
  });

  it("starts muted when the person muted earlier in this session", async () => {
    window.sessionStorage.setItem("beryl-feed-muted", "1");
    renderFeed([post("v1")]);
    await waitFor(() => expect(playing.size).toBe(1));
    expect((within(screen.getByTestId("post-v1")).getByTestId("feed-video") as HTMLVideoElement).muted).toBe(true);
    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeInTheDocument();
  });
});

describe("feed: swipes", () => {
  it("swiping right to left on a video opens the poster's channel; vertical drags and short moves don't", () => {
    renderFeed([post("v1")]);
    swipe(mediaOf("v1"), -30);
    swipe(mediaOf("v1"), -80, -120);
    expect(push).not.toHaveBeenCalled();
    swipe(mediaOf("v1"), -120);
    expect(push).toHaveBeenCalledWith("/channel/ann");
  });

  it("photo posts swipe between photos, and past the last photo to the channel", () => {
    renderFeed([photoPost("p1", 3)]);
    expect(screen.getByRole("img", { name: "Photo 1 of 3 by Ann TV" })).toBeInTheDocument();
    swipe(mediaOf("p1"), -120);
    expect(screen.getByRole("img", { name: "Photo 2 of 3 by Ann TV" })).toBeInTheDocument();
    swipe(mediaOf("p1"), 120);
    expect(screen.getByRole("img", { name: "Photo 1 of 3 by Ann TV" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(screen.getByRole("img", { name: "Photo 3 of 3 by Ann TV" })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    swipe(mediaOf("p1"), -120);
    expect(push).toHaveBeenCalledWith("/channel/ann");
    // Photo posts have no sound control.
    expect(screen.queryByRole("button", { name: /Turn sound/ })).not.toBeInTheDocument();
  });

  it("classifies gestures", () => {
    expect(classifyGesture(3, -4)).toBe("tap");
    expect(classifyGesture(-80, 10)).toBe("swipe-left");
    expect(classifyGesture(80, 10)).toBe("swipe-right");
    expect(classifyGesture(-60, 70)).toBe("none");
  });
});

describe("feed: actions", () => {
  it(`counts a view after ${VIEW_AFTER_SECONDS} s on screen, once, and never for my own post`, async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderFeed([post("v1"), post("v2", { isMine: true })]);
    act(() => {
      vi.advanceTimersByTime(VIEW_AFTER_SECONDS * 1000 - 100);
    });
    expect(calls("POST", "/api/videos/v1/view")).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    await waitFor(() => expect(calls("POST", "/api/videos/v1/view")).toHaveLength(1));

    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(calls("POST", "/api/videos/v2/view")).toHaveLength(0);
    expect(calls("POST", "/api/videos/v1/view")).toHaveLength(1);
  });

  it("like, follow from the avatar, and every icon button is labelled", async () => {
    stubFetch({ "POST /api/videos/v1/like": { liked: true, likeCount: 3 } });
    renderFeed([post("v1"), post("v2")]);
    const card = screen.getByTestId("post-v1");
    fireEvent.click(within(card).getByRole("button", { name: "Like, 2 likes" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Unlike, 3 likes" })).toBeInTheDocument());

    fireEvent.click(within(card).getByRole("button", { name: "Follow Ann TV" }));
    await waitFor(() => expect(calls("POST", "/api/users/u1/follow")).toHaveLength(1));
    // Every post by that channel now shows as followed.
    expect(screen.queryByRole("button", { name: "Follow Ann TV" })).not.toBeInTheDocument();

    expect(within(card).getByRole("link", { name: "Ann TV's channel" })).toHaveAttribute("href", "/channel/ann");
    expect(within(card).getByRole("button", { name: "Comments, 1" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Share, 3 shares" })).toBeInTheDocument();
    for (const button of within(card).getAllByRole("button")) expect(button).toHaveAccessibleName();
  });

  it("comments open in a sheet while the post keeps playing", async () => {
    stubFetch({ "GET /api/videos/v1/comments": { items: [], nextCursor: null } });
    renderFeed([post("v1")]);
    await waitFor(() => expect(playing.size).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Comments, 1" }));
    expect(await screen.findByRole("dialog", { name: "Comments" })).toBeInTheDocument();
    expect(await screen.findByText("No comments yet. Start the conversation.")).toBeInTheDocument();
    expect(playing.size).toBe(1);
  });

  it("long captions expand and collapse", () => {
    renderFeed([post("v1", { caption: "a".repeat(200) })]);
    const more = screen.getByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Less" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("ShareSheet", () => {
  const inbox = {
    items: [
      { kind: "chat", id: "c1", name: "Ada", avatarUrl: null, isOnline: null, lastMessage: null, unreadCount: 0, isMuted: false, canMessage: true, memberCount: null, otherUserId: "u9" },
      { kind: "group", id: "g1", name: "Weekend crew", avatarUrl: null, isOnline: null, lastMessage: null, unreadCount: 0, isMuted: false, canMessage: null, memberCount: 3, otherUserId: null },
      { kind: "chat", id: "c2", name: "Blocked", avatarUrl: null, isOnline: null, lastMessage: null, unreadCount: 0, isMuted: false, canMessage: false, memberCount: null, otherUserId: "u8" },
    ],
    nextCursor: null,
  };

  it("copies the link and sends it into a chat or a group; each counts as a share", async () => {
    stubFetch({ "GET /api/inbox?filter=all": inbox, "POST /api/videos/v1/share": { shareCount: 4 } });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const onShared = vi.fn();
    withClient(<ShareSheet post={post("v1")} onClose={() => {}} onShared={onShared} />);
    const url = `${window.location.origin}/channels/v/v1`;

    expect(screen.queryByRole("button", { name: /Share to apps/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument();
    await waitFor(() => expect(onShared).toHaveBeenCalledWith(4));

    fireEvent.click(await screen.findByRole("button", { name: "Send to Ada" }));
    await waitFor(() => expect(calls("POST", "/api/chats/c1/messages")).toHaveLength(1));
    expect(JSON.parse(calls("POST", "/api/chats/c1/messages")[0]![1].body as string)).toEqual({ text: url });
    expect(await screen.findByRole("button", { name: "Sent to Ada" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Send to Weekend crew" }));
    await waitFor(() => expect(calls("POST", "/api/groups/g1/messages")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Can't message Blocked" })).toBeDisabled();
    expect(calls("POST", "/api/videos/v1/share").length).toBeGreaterThanOrEqual(3);
  });

  it("offers the phone's share sheet where the browser has one", async () => {
    stubFetch({ "GET /api/inbox?filter=all": inbox, "POST /api/videos/v1/share": { shareCount: 1 } });
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    withClient(<ShareSheet post={post("v1")} onClose={() => {}} onShared={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Share to apps" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: `${window.location.origin}/channels/v/v1` })));
    await waitFor(() => expect(calls("POST", "/api/videos/v1/share")).toHaveLength(1));
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  });
});

describe("PostMenu", () => {
  it("someone else's post: Not interested hides it; Report sends a reason", async () => {
    const user = userEvent.setup();
    const onRemoved = vi.fn();
    const { unmount } = withClient(<PostMenu post={post("v1")} caption="c" onClose={() => {}} onCaptionSaved={() => {}} onRemoved={onRemoved} />);
    expect(screen.queryByRole("button", { name: "Delete post" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Not interested" }));
    await waitFor(() => expect(calls("POST", "/api/videos/v1/hide")).toHaveLength(1));
    await waitFor(() => expect(onRemoved).toHaveBeenCalled());
    unmount();

    const onRemoved2 = vi.fn();
    withClient(<PostMenu post={post("v2")} caption="c" onClose={() => {}} onCaptionSaved={() => {}} onRemoved={onRemoved2} />);
    await user.click(screen.getByRole("button", { name: "Report" }));
    expect(screen.getByRole("dialog", { name: "Report this post" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send report" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a reason.");
    await user.click(screen.getByRole("radio", { name: "Spam or scam" }));
    await user.type(screen.getByLabelText(/More details/), "fake giveaway");
    await user.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(calls("POST", "/api/videos/v2/report")).toHaveLength(1));
    expect(JSON.parse(calls("POST", "/api/videos/v2/report")[0]![1].body as string)).toEqual({ reason: "spam", details: "fake giveaway" });
    await waitFor(() => expect(onRemoved2).toHaveBeenCalled());
  });

  it("my post: edit the caption, and delete only after confirming", async () => {
    const user = userEvent.setup();
    const onCaptionSaved = vi.fn();
    const onRemoved = vi.fn();
    const mine = post("v1", { isMine: true });
    const { unmount } = withClient(<PostMenu post={mine} caption="old" onClose={() => {}} onCaptionSaved={onCaptionSaved} onRemoved={onRemoved} />);
    expect(screen.queryByRole("button", { name: "Report" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit caption" }));
    const box = screen.getByLabelText("Caption");
    await user.clear(box);
    await user.type(box, "new caption");
    await user.click(screen.getByRole("button", { name: "Save caption" }));
    await waitFor(() => expect(calls("PATCH", "/api/videos/v1")).toHaveLength(1));
    expect(onCaptionSaved).toHaveBeenCalledWith("new caption");
    unmount();

    withClient(<PostMenu post={mine} caption="old" onClose={() => {}} onCaptionSaved={() => {}} onRemoved={onRemoved} />);
    await user.click(screen.getByRole("button", { name: "Delete post" }));
    expect(screen.getByRole("alertdialog", { name: "Delete this post?" })).toBeInTheDocument();
    expect(calls("DELETE", "/api/videos/v1")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await waitFor(() => expect(calls("DELETE", "/api/videos/v1")).toHaveLength(1));
    await waitFor(() => expect(onRemoved).toHaveBeenCalled());
  });
});

describe("VideoComments", () => {
  const comment = (id: string, canDelete: boolean): VideoCommentItem => ({
    commentId: id,
    author: { userId: `a-${id}`, name: `Person ${id}`, username: `p${id}`, avatarUrl: null },
    text: `comment ${id}`,
    createdAt: new Date().toISOString(),
    canDelete,
  });

  it("lists newest first, loads more, posts, and deletes only where allowed", async () => {
    stubFetch({
      "GET /api/videos/v1/comments": { items: [comment("c2", true), comment("c1", false)], nextCursor: "next" },
      "GET /api/videos/v1/comments?cursor=next": { items: [comment("c0", false)], nextCursor: null },
      "POST /api/videos/v1/comments": { comment: comment("c3", true) },
    });
    const onCountChange = vi.fn();
    withClient(<VideoComments videoId="v1" onCountChange={onCountChange} />);

    const list = await screen.findByRole("region", { name: "Comments" });
    expect(await within(list).findByText("comment c2")).toBeInTheDocument();
    expect(within(list).getAllByText(/^comment c/).map((el) => el.textContent)).toEqual(["comment c2", "comment c1"]);
    expect(screen.getByRole("button", { name: "Delete comment by Person c2" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete comment by Person c1" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("comment c0")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
    await waitFor(() => expect(calls("POST", "/api/videos/v1/comments")).toHaveLength(1));
    expect(JSON.parse(calls("POST", "/api/videos/v1/comments")[0]![1].body as string)).toEqual({ text: "hello" });
    await waitFor(() => expect(onCountChange).toHaveBeenCalledWith(1));

    fireEvent.click(screen.getByRole("button", { name: "Delete comment by Person c2" }));
    await waitFor(() => expect(calls("DELETE", "/api/videos/v1/comments/c2")).toHaveLength(1));
    await waitFor(() => expect(onCountChange).toHaveBeenCalledWith(-1));
  });
});

describe("VideoGrid", () => {
  it("shows videos and photo posts with counts (views only on my own) and opens the tapped one", () => {
    const onOpen = vi.fn();
    render(<VideoGrid videos={[post("v1"), photoPost("p2", 4, { isMine: true, viewCount: 9 })]} onOpen={onOpen} />);
    expect(screen.getAllByLabelText(/views/)).toHaveLength(1);
    expect(screen.getByLabelText("9 views")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open 4 photos: caption p2 by Ann TV" }));
    expect(onOpen).toHaveBeenCalledWith(1);
    expect(screen.getByRole("button", { name: "Open video: caption v1 by Ann TV" })).toBeInTheDocument();
    expect(videoPosterUrl("https://res.cloudinary.com/x/video/upload/v1/a.mp4")).toBe("https://res.cloudinary.com/x/video/upload/so_0/v1/a.jpg");
    expect([formatCompactCount(999), formatCompactCount(1200), formatCompactCount(25_000), formatCompactCount(3_400_000)]).toEqual(["999", "1.2K", "25K", "3.4M"]);
  });
});
