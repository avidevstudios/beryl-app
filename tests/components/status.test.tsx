import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { StatusViewer, type ViewerGroup } from "@/components/status/status-viewer";
import { StatusList, firstUnseenIndex } from "@/components/status/status-list";
import { MessageBubble } from "@/components/chat/message-bubble";
import { STATUS_DISPLAY_MS } from "@/lib/status-config";
import type { StatusFeed, StatusItem } from "@/types/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/status" }));

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const item = (id: string, overrides: Partial<StatusItem> = {}): StatusItem => ({
  statusId: id,
  type: "text",
  text: `text ${id}`,
  backgroundColor: "#03498F",
  media: null,
  createdAt: ago(10),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  viewed: false,
  ...overrides,
});
const author = (userId: string, name: string) => ({ userId, name, username: name.toLowerCase(), avatarUrl: null });

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(routes: Record<string, unknown>) {
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const body = key in routes ? routes[key] : { ok: true };
    return { ok: true, status: 200, json: async () => body };
  });
  vi.stubGlobal("fetch", fetchMock);
}
const calls = (method: string, url: string) => fetchMock.mock.calls.filter(([u, init]) => u === url && (init?.method ?? "GET") === method);

function withClient(node: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
}

beforeEach(() => stubFetch({}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("StatusViewer", () => {
  const people: ViewerGroup[] = [
    { author: author("u1", "Ann"), statuses: [item("s1"), item("s2")], canReply: true, isMine: false },
    { author: author("u2", "Bob"), statuses: [item("s3", { type: "image", text: "Beach", backgroundColor: null, media: { url: "https://res.cloudinary.com/x/beach.jpg", width: 800, height: 600, durationSeconds: null } })], canReply: false, isMine: false },
  ];
  const widths = () => screen.getAllByTestId("status-progress").map((el) => (el as HTMLElement).style.width);

  it("one progress bar per status; auto-advances, then on to the next person, then closes", async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    withClient(<StatusViewer groups={people} startGroup={0} startIndex={0} onClose={onClose} />);

    expect(screen.getByText("text s1")).toBeInTheDocument();
    expect(widths()).toEqual(["0%", "0%"]);
    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS / 2));
    expect(parseFloat(widths()[0]!)).toBeGreaterThan(40);

    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS / 2 + 100));
    expect(screen.getByText("text s2")).toBeInTheDocument();
    expect(widths()[0]).toBe("100%");

    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS + 100));
    expect(screen.getByRole("img", { name: "Beach" })).toBeInTheDocument(); // Bob's photo, with its caption
    expect(screen.getByText("Beach")).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS + 100));
    expect(onClose).toHaveBeenCalled();
  });

  it("pauses while held; next / previous / close", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    withClient(<StatusViewer groups={people} startGroup={0} startIndex={0} onClose={onClose} />);

    fireEvent.pointerDown(screen.getByTestId("status-stage"));
    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS * 3));
    expect(screen.getByText("text s1")).toBeInTheDocument();
    fireEvent.pointerUp(screen.getByTestId("status-stage"));

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("text s2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("text s1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("records a view for each status opened (someone else's), and replies privately", async () => {
    withClient(<StatusViewer groups={people} startGroup={0} startIndex={0} onClose={() => {}} />);
    await waitFor(() => expect(calls("POST", "/api/status/s1/view")).toHaveLength(1));

    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), { target: { value: "Nice!" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(calls("POST", "/api/status/s1/reply")).toHaveLength(1));
    expect(JSON.parse(calls("POST", "/api/status/s1/reply")[0]![1].body as string)).toEqual({ text: "Nice!" });
    expect(await screen.findByText("Reply sent")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // Bob doesn't accept messages from this viewer: no reply box.
    await waitFor(() => expect(calls("POST", "/api/status/s3/view")).toHaveLength(1));
    expect(screen.queryByRole("textbox", { name: "Reply" })).not.toBeInTheDocument();
  });

  it("your own status: no view recorded, see who viewed it, delete it", async () => {
    stubFetch({
      "GET /api/status/m1/viewers": { viewers: [{ ...author("u9", "Zoe"), viewedAt: ago(2) }] },
    });
    const onClose = vi.fn();
    const mine: ViewerGroup[] = [{ author: author("me", "Me"), statuses: [item("m1", { viewCount: 1 })], canReply: false, isMine: true }];
    withClient(<StatusViewer groups={mine} startGroup={0} startIndex={0} onClose={onClose} />);

    expect(screen.getByText("My status")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Seen by 1" }));
    expect(await within(screen.getByLabelText("Viewers")).findByText("Zoe")).toBeInTheDocument();
    expect(calls("POST", "/api/status/m1/view")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Delete status" }));
    await waitFor(() => expect(calls("DELETE", "/api/status/m1")).toHaveLength(1));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("videos play with a sound control", () => {
    const clip: ViewerGroup[] = [
      {
        author: author("u1", "Ann"),
        statuses: [item("v1", { type: "video", text: null, backgroundColor: null, media: { url: "https://res.cloudinary.com/x/clip.mp4", width: 720, height: 1280, durationSeconds: 12 } })],
        canReply: false,
        isMine: false,
      },
    ];
    withClient(<StatusViewer groups={clip} startGroup={0} startIndex={0} onClose={() => {}} />);
    const video = screen.getByTestId("status-video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe("https://res.cloudinary.com/x/clip.mp4");
    expect(video.muted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect((screen.getByTestId("status-video") as HTMLVideoElement).muted).toBe(true);
  });
});

describe("StatusList", () => {
  it("my status, then recent (unseen) and viewed updates; opening a person starts at their first unseen status", async () => {
    const feed: StatusFeed = {
      mine: [],
      recent: [
        { author: author("u1", "Ann"), statuses: [item("a1", { viewed: true }), item("a2")], latestAt: ago(1), allViewed: false, canReply: true },
        { author: author("u3", "Cat"), statuses: [item("c1")], latestAt: ago(5), allViewed: false, canReply: true },
      ],
      viewed: [{ author: author("u2", "Bob"), statuses: [item("b1", { viewed: true })], latestAt: ago(3), allViewed: true, canReply: true }],
    };
    stubFetch({
      "GET /api/status": feed,
      "GET /api/auth/me": { user: { userId: "me", name: "Me", username: "me", avatarUrl: null }, channelProfile: null },
    });
    withClient(<StatusList />);

    expect(await screen.findByText("Tap to add a status update")).toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "Recent updates" });
    expect(within(recent).getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Ann"),
      expect.stringContaining("Cat"),
    ]);
    expect(within(screen.getByRole("region", { name: "Viewed updates" })).getByText("Bob")).toBeInTheDocument();

    fireEvent.click(within(recent).getByText("Ann"));
    expect(await screen.findByText("text a2")).toBeInTheDocument(); // a1 already seen

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Add status" }));
    expect(screen.getByRole("form", { name: "New status" })).toBeInTheDocument();
  });

  it("firstUnseenIndex", () => {
    expect(firstUnseenIndex({ statuses: [item("1", { viewed: true }), item("2", { viewed: false })] })).toBe(1);
    expect(firstUnseenIndex({ statuses: [item("1", { viewed: true })] })).toBe(0);
  });
});

describe("a reply's status quote", () => {
  it("shows the status, or that it's no longer available", () => {
    const base = { text: "Gorgeous!", createdAt: new Date().toISOString() };
    const { rerender } = render(
      <MessageBubble message={{ ...base, statusReply: { statusId: "s1", kind: "text", snippet: "Sunset", available: true } }} isMine={false} status="sent" />
    );
    expect(screen.getByTestId("status-quote")).toHaveTextContent("Sunset");
    rerender(<MessageBubble message={{ ...base, statusReply: { statusId: "s1", kind: "image", snippet: null, available: true } }} isMine={false} status="sent" />);
    expect(screen.getByTestId("status-quote")).toHaveTextContent("Photo status");
    rerender(<MessageBubble message={{ ...base, statusReply: { statusId: "s1", kind: "text", snippet: null, available: false } }} isMine={false} status="sent" />);
    expect(screen.getByTestId("status-quote")).toHaveTextContent("Status no longer available");
  });
});
