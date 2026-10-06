import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { VideoPlayer } from "@/components/channels/video-player";
import { VideoComments } from "@/components/channels/video-comments";
import { VideoGrid } from "@/components/channels/video-grid";
import { VIEW_AFTER_SECONDS, videoPosterUrl } from "@/lib/channel-config";
import type { VideoCommentItem, VideoPost } from "@/types/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const video = (id: string, overrides: Partial<VideoPost> = {}): VideoPost => ({
  videoId: id,
  channel: { userId: "u1", username: "ann", displayName: "Ann TV", avatarUrl: null },
  url: `https://res.cloudinary.com/x/video/upload/v1/${id}.mp4`,
  posterUrl: `https://res.cloudinary.com/x/video/upload/so_0/v1/${id}.jpg`,
  width: 720,
  height: 1280,
  durationSeconds: 30,
  caption: `caption ${id}`,
  createdAt: new Date().toISOString(),
  likeCount: 2,
  commentCount: 1,
  viewCount: 5,
  likedByMe: false,
  isMine: false,
  followingChannel: false,
  ...overrides,
});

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
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

beforeEach(() => stubFetch({}));
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VideoPlayer", () => {
  it("muted autoplay with a sound toggle, caption, channel link, next / previous", () => {
    withClient(<VideoPlayer videos={[video("v1"), video("v2")]} startIndex={0} onClose={() => {}} />);
    const el = screen.getByTestId("channel-video") as HTMLVideoElement;
    expect(el.getAttribute("src")).toContain("v1.mp4");
    expect(el.muted).toBe(true);
    expect(el.autoplay).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect((screen.getByTestId("channel-video") as HTMLVideoElement).muted).toBe(false);

    expect(screen.getByText("caption v1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ann TV/ })).toHaveAttribute("href", "/channel/ann");
    expect(screen.getByRole("button", { name: "Previous video" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next video" }));
    expect(screen.getByText("caption v2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next video" })).toBeDisabled();
  });

  it("like, follow and copy link", async () => {
    const user = userEvent.setup();
    stubFetch({ "POST /api/videos/v1/like": { liked: true, likeCount: 3 } });
    withClient(<VideoPlayer videos={[video("v1")]} startIndex={0} onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Like" }));
    expect(await screen.findByRole("button", { name: "Unlike" })).toHaveTextContent("3");
    expect(calls("POST", "/api/videos/v1/like")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Follow" }));
    expect(screen.getByRole("button", { name: "Following" })).toBeInTheDocument();
    await waitFor(() => expect(calls("POST", "/api/users/u1/follow")).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/channels/v/v1`);
    expect(screen.getByText("Link copied")).toBeInTheDocument();
  });

  it(`records a view after ${VIEW_AFTER_SECONDS} s of playback — once, and never for your own video`, async () => {
    const { unmount } = withClient(<VideoPlayer videos={[video("v1")]} startIndex={0} onClose={() => {}} />);
    const el = screen.getByTestId("channel-video") as HTMLVideoElement;
    Object.defineProperty(el, "currentTime", { value: 1, configurable: true });
    fireEvent.timeUpdate(el);
    expect(calls("POST", "/api/videos/v1/view")).toHaveLength(0);
    Object.defineProperty(el, "currentTime", { value: VIEW_AFTER_SECONDS + 0.5, configurable: true });
    fireEvent.timeUpdate(el);
    fireEvent.timeUpdate(el);
    await waitFor(() => expect(calls("POST", "/api/videos/v1/view")).toHaveLength(1));
    unmount();

    withClient(<VideoPlayer videos={[video("mine", { isMine: true })]} startIndex={0} onClose={() => {}} />);
    const own = screen.getByTestId("channel-video") as HTMLVideoElement;
    Object.defineProperty(own, "currentTime", { value: 10, configurable: true });
    fireEvent.timeUpdate(own);
    expect(calls("POST", "/api/videos/mine/view")).toHaveLength(0);
  });

  it("the owner sees totals, edits the caption and deletes the video", async () => {
    const onClose = vi.fn();
    withClient(<VideoPlayer videos={[video("mine", { isMine: true, viewCount: 42 })]} startIndex={0} onClose={onClose} />);
    expect(screen.getByLabelText("42 views")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Follow" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit caption" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Caption" }), { target: { value: "new caption" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("new caption")).toBeInTheDocument();
    expect(JSON.parse(calls("PATCH", "/api/videos/mine")[0]![1].body as string)).toEqual({ caption: "new caption" });

    fireEvent.click(screen.getByRole("button", { name: "Delete video" }));
    await waitFor(() => expect(calls("DELETE", "/api/videos/mine")).toHaveLength(1));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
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
    withClient(<VideoComments videoId="v1" />);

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

    fireEvent.click(screen.getByRole("button", { name: "Delete comment by Person c2" }));
    await waitFor(() => expect(calls("DELETE", "/api/videos/v1/comments/c2")).toHaveLength(1));
  });
});

describe("VideoGrid", () => {
  it("shows counts (views only on your own videos) and opens the player", () => {
    const onOpen = vi.fn();
    render(<VideoGrid videos={[video("v1"), video("v2", { isMine: true, viewCount: 9 })]} onOpen={onOpen} showChannel />);
    expect(screen.getAllByLabelText(/views/)).toHaveLength(1);
    expect(screen.getByLabelText("9 views")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /caption v2/ }));
    expect(onOpen).toHaveBeenCalledWith(1);
    expect(videoPosterUrl("https://res.cloudinary.com/x/video/upload/v1/a.mp4")).toBe("https://res.cloudinary.com/x/video/upload/so_0/v1/a.jpg");
  });
});
