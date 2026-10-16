import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { MessageComposer } from "@/components/chat/message-composer";
import { VoiceNotePlayer } from "@/components/chat/voice-note-player";
import { SongPicker } from "@/components/songs/song-picker";
import { SongClipEditor, defaultSongSettings, type SongSettings } from "@/components/songs/song-clip-editor";
import { SongLabel } from "@/components/songs/song-label";
import { SongPageView } from "@/components/songs/song-page";
import { isFocusedScreen, isImmersiveScreen } from "@/components/nav/nav-config";
import { PostComposer } from "@/components/channels/post-composer";
import { FeedPost, PHOTO_SLIDE_MS } from "@/components/channels/feed/feed-post";
import { StatusViewer } from "@/components/status/status-viewer";
import { StatusComposer } from "@/components/status/status-composer";
import { ToastProvider } from "@/components/ui/toast";
import { feedSound } from "@/components/channels/feed/feed-sound";
import { recorderErrorMessage } from "@/hooks/use-voice-recorder";
import { STATUS_DISPLAY_MS } from "@/lib/status-config";
import type { PostSong, SongItem, StatusItem, VideoPost } from "@/types/api";
import type { SignedUploadPayload } from "@/types/media";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));

class TestPointerEvent extends MouseEvent {}
Object.defineProperty(window, "PointerEvent", { value: TestPointerEvent, configurable: true });

const song: SongItem = {
  songId: "a".repeat(24),
  title: "Sunrise",
  artist: "Ada",
  coverUrl: null,
  audioUrl: "https://res.cloudinary.com/demo/video/upload/v1/beryl/songs/audio/sunrise.mp3",
  durationSeconds: 120,
  useCount: 3,
};
const other: SongItem = { ...song, songId: "b".repeat(24), title: "Moonlight", artist: "Bo", useCount: 1 };

const me = {
  user: { userId: "u1", email: "ann@example.com", name: "Ann", username: "ann", avatarUrl: null, bio: null, hasChannel: true, phoneNumber: null, phoneVerified: false },
};

const signed = (kind: "image" | "audio" | "video", publicId: string): SignedUploadPayload => ({
  uploadUrl: `https://api.cloudinary.com/v1_1/demo/${kind === "image" ? "image" : "video"}/upload`,
  kind,
  resourceType: kind === "image" ? "image" : "video",
  fields: { api_key: "key", timestamp: 1, signature: "sig", public_id: publicId, allowed_formats: "jpg,png,webm,mp3" },
});

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(routes: Record<string, unknown | ((body: unknown) => unknown)>) {
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const route = routes[key];
    const body = typeof route === "function" ? route(init?.body ? JSON.parse(String(init.body)) : undefined) : (route ?? { ok: true });
    return { ok: true, status: 200, json: async () => body };
  });
  vi.stubGlobal("fetch", fetchMock);
}
const bodyOf = (method: string, url: string) => {
  const call = fetchMock.mock.calls.find(([u, init]) => u === url && (init?.method ?? "GET") === method);
  return call ? JSON.parse(String(call[1].body)) : undefined;
};

const withClient = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>
  );

// Direct uploads: the XHR "succeeds" straight away with the signed public_id.
class FakeXHR {
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open() {}
  abort() {}
  send(body: FormData) {
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
      this.status = 200;
      this.responseText = JSON.stringify({ public_id: body.get("public_id") });
      this.onload?.();
    }, 0);
  }
}

// Media elements: jsdom can't play, so track "playing" by element.
let playingEls: Set<HTMLMediaElement>;
let blobCount = 0;

beforeEach(() => {
  stubFetch({});
  feedSound.reset();
  window.localStorage.clear();
  playingEls = new Set();
  blobCount = 0;
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:preview-${++blobCount}`, revokeObjectURL: () => {} }));
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return !playingEls.has(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    playingEls.add(this);
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (playingEls.delete(this)) this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(() => {
  cleanup(); // unmount while the media mocks are still in place
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const uploadContext = { purpose: "chat_message" as const, targetId: "c1" };

describe("Chat composer: the + menu", () => {
  it("opens Media and File; the + turns into an x; x, Escape and a click outside close it", async () => {
    const user = userEvent.setup();
    render(<MessageComposer chatId="c1" onSend={() => {}} uploadContext={uploadContext} />);
    const plus = screen.getByRole("button", { name: "Add attachment" });
    expect(screen.getByTestId("plus-icon")).not.toHaveClass("rotate-45");
    expect(screen.getByTestId("plus-icon")).toHaveClass("motion-reduce:transition-none");

    await user.click(plus);
    expect(screen.getByRole("button", { name: "Close attachment menu" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("plus-icon")).toHaveClass("rotate-45");
    expect(screen.getByRole("menuitem", { name: "Media" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "File" })).toBeInTheDocument();

    // The x closes it.
    await user.click(screen.getByRole("button", { name: "Close attachment menu" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add attachment" })).toBeInTheDocument();

    // Escape closes it.
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // A click outside closes it.
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("Media picks photos and videos only; File picks any allowed file", async () => {
    const user = userEvent.setup();
    render(<MessageComposer chatId="c1" onSend={() => {}} uploadContext={uploadContext} />);
    const input = screen.getByTestId("attachment-input") as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => {});

    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    await user.click(screen.getByRole("menuitem", { name: "Media" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const media = input.accept.split(",");
    expect(media).toContain("image/jpeg");
    expect(media).toContain("video/mp4");
    expect(media.every((t) => t.startsWith("image/") || t.startsWith("video/"))).toBe(true);

    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    await user.click(screen.getByRole("menuitem", { name: "File" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
    expect(input.accept).toContain("application/pdf");
    expect(input.accept).toContain("audio/webm");
  });

  it("keeps an unsent message as a draft for that chat", async () => {
    const user = userEvent.setup();
    const first = render(<MessageComposer chatId="c1" onSend={() => {}} />);
    await user.type(screen.getByLabelText("Type a message"), "see you at 6");
    first.unmount();

    render(<MessageComposer chatId="c1" onSend={() => {}} />);
    expect(screen.getByLabelText("Type a message")).toHaveValue("see you at 6");
  });
});

// A MediaRecorder that hands back one chunk when stopped.
class FakeRecorder {
  static isTypeSupported = (t: string) => t.startsWith("audio/webm");
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["voice"], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

function stubMicrophone(getUserMedia: () => Promise<unknown>) {
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn(getUserMedia) }, configurable: true });
}

describe("Chat composer: voice notes", () => {
  it("asks for the microphone only when recording starts; records with a timer, stops to a preview, and sends as a voice note", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    stubMicrophone(async () => ({ getTracks: () => [{ stop: () => {} }] }));
    stubFetch({ "POST /api/uploads/sign": signed("audio", "beryl/chats/c1/u1/vn") });
    render(<MessageComposer chatId="c1" onSend={onSend} uploadContext={uploadContext} />);
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Record a voice note" }));
    const bar = await screen.findByTestId("voice-recording");
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(within(bar).getByRole("timer")).toHaveAccessibleName("Recording, 0:00");
    expect(within(bar).getByRole("button", { name: "Cancel recording" })).toBeInTheDocument();

    await user.click(within(bar).getByRole("button", { name: "Stop recording" }));
    const preview = await screen.findByTestId("voice-preview");
    expect(within(preview).getByRole("button", { name: "Play voice note preview" })).toBeInTheDocument();
    expect(within(preview).getByRole("button", { name: "Delete voice note" })).toBeInTheDocument();

    await user.click(within(preview).getByRole("button", { name: "Send voice note" }));
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("", [expect.objectContaining({ publicId: "beryl/chats/c1/u1/vn", kind: "audio", voiceNote: true, waveform: expect.any(Array) })])
    );
    expect(bodyOf("POST", "/api/uploads/sign")).toMatchObject({ purpose: "chat_message", targetId: "c1", mimeType: "audio/webm" });
    // Back to the normal composer.
    await waitFor(() => expect(screen.getByLabelText("Type a message")).toBeInTheDocument());
  });

  it("Cancel throws the recording away; Delete removes a finished one", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    stubMicrophone(async () => ({ getTracks: () => [{ stop: () => {} }] }));
    render(<MessageComposer chatId="c1" onSend={onSend} uploadContext={uploadContext} />);

    await user.click(screen.getByRole("button", { name: "Record a voice note" }));
    await user.click(await screen.findByRole("button", { name: "Cancel recording" }));
    expect(screen.getByLabelText("Type a message")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Record a voice note" }));
    await user.click(await screen.findByRole("button", { name: "Stop recording" }));
    await user.click(await screen.findByRole("button", { name: "Delete voice note" }));
    expect(screen.getByLabelText("Type a message")).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("explains clearly when the microphone is blocked", async () => {
    const user = userEvent.setup();
    stubMicrophone(async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    });
    render(<MessageComposer chatId="c1" onSend={() => {}} uploadContext={uploadContext} />);
    await user.click(screen.getByRole("button", { name: "Record a voice note" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(recorderErrorMessage(new DOMException("x", "NotAllowedError")));
    expect(recorderErrorMessage(new DOMException("x", "NotAllowedError"))).toMatch(/Microphone access is blocked/);
  });
});

describe("Voice note player", () => {
  it("plays and pauses, changes speed 1x, 1.5x, 2x, and only one voice note plays at a time", async () => {
    const user = userEvent.setup();
    render(
      <>
        <VoiceNotePlayer url="https://res.cloudinary.com/demo/video/upload/a.webm" durationSeconds={12} waveform={[10, 50, 90]} label="First note" />
        <VoiceNotePlayer url="https://res.cloudinary.com/demo/video/upload/b.webm" durationSeconds={8} waveform={null} label="Second note" />
      </>
    );
    expect(screen.getByText("0:12")).toBeInTheDocument();

    const speed = screen.getAllByRole("button", { name: /Playback speed/ })[0]!;
    expect(speed).toHaveAccessibleName("Playback speed 1x. Change speed");
    await user.click(speed);
    expect(speed).toHaveAccessibleName("Playback speed 1.5x. Change speed");
    await user.click(speed);
    expect(speed).toHaveAccessibleName("Playback speed 2x. Change speed");
    await user.click(speed);
    expect(speed).toHaveAccessibleName("Playback speed 1x. Change speed");

    await user.click(screen.getByRole("button", { name: "Play first note" }));
    expect(screen.getByRole("button", { name: "Pause first note" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play second note" }));
    expect(screen.getByRole("button", { name: "Pause second note" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play first note" })).toBeInTheDocument(); // the first one stopped
  });
});

describe("Song picker", () => {
  it("shows Trending, previews one song at a time, searches by title or artist, and picks a song", async () => {
    const user = userEvent.setup();
    stubFetch({
      "GET /api/songs/trending": { items: [song, other] },
      "GET /api/songs?q=moon": { items: [other], nextCursor: null },
    });
    const onSelect = vi.fn();
    withClient(<SongPicker onSelect={onSelect} onClose={() => {}} />);

    const list = await screen.findByRole("list", { name: "Trending songs" });
    expect(within(list).getByText("Sunrise")).toBeInTheDocument();
    expect(within(list).getByText("Ada · 2:00")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Preview Sunrise" }));
    expect(screen.getByRole("button", { name: "Stop preview of Sunrise" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Preview Moonlight" }));
    expect(screen.getByRole("button", { name: "Preview Sunrise" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop preview of Moonlight" })).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search songs or artists" }), "moon");
    const results = await screen.findByRole("list", { name: "Search results" });
    expect(within(results).queryByText("Sunrise")).not.toBeInTheDocument();
    await user.click(within(results).getByRole("button", { name: "Use Moonlight" }));
    expect(onSelect).toHaveBeenCalledWith(other);
  });

  it("says so when nothing matches", async () => {
    const user = userEvent.setup();
    stubFetch({ "GET /api/songs/trending": { items: [] }, "GET /api/songs?q=zzz": { items: [], nextCursor: null } });
    withClient(<SongPicker onSelect={() => {}} onClose={() => {}} />);
    expect(await screen.findByText("Nothing trending yet")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Search songs or artists" }), "zzz");
    expect(await screen.findByText("No songs found")).toBeInTheDocument();
  });
});

function ClipEditorHarness({ hasOriginalSound, onValue }: { hasOriginalSound: boolean; onValue: (v: SongSettings) => void }) {
  const [value, setValue] = useState(defaultSongSettings(song));
  return (
    <SongClipEditor
      song={song}
      value={value}
      onChange={(v) => {
        setValue(v);
        onValue(v);
      }}
      hasOriginalSound={hasOriginalSound}
      onChangeSong={() => {}}
      onRemove={() => {}}
    />
  );
}

describe("Song clip editor", () => {
  it("chooses the start, a 15 to 60 second part, and both volumes; Mute original sound sets it to 0 and back", async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<ClipEditorHarness hasOriginalSound onValue={onValue} />);
    expect(defaultSongSettings(song)).toEqual({ startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.3 });

    fireEvent.change(screen.getByLabelText(/^Starts at/), { target: { value: "100" } });
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ startSeconds: 90 })); // the part has to fit in the song
    fireEvent.change(screen.getByLabelText(/^Length/), { target: { value: "60" } });
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ clipSeconds: 60, startSeconds: 60 }));
    fireEvent.change(screen.getByLabelText(/^Length/), { target: { value: "5" } });
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ clipSeconds: 15 }));
    fireEvent.change(screen.getByLabelText(/^Song volume/), { target: { value: "50" } });
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ songVolume: 0.5 }));

    const mute = screen.getByRole("switch", { name: "Mute original sound" });
    await user.click(mute);
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ originalVolume: 0 }));
    expect(screen.getByText("Muted")).toBeInTheDocument();
    await user.click(mute);
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({ originalVolume: 0.3 }));

    await user.click(screen.getByRole("button", { name: "Play the chosen part" }));
    expect(screen.getByRole("button", { name: "Pause the chosen part" })).toBeInTheDocument();
  });

  it("photos have no original sound to balance", () => {
    render(<ClipEditorHarness hasOriginalSound={false} onValue={() => {}} />);
    expect(screen.queryByRole("switch", { name: "Mute original sound" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Original sound volume/)).not.toBeInTheDocument();
  });

  it("the song label links to the song's page, or says Original sound", () => {
    const postSong: PostSong = { ...song, startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.3 };
    const { rerender } = render(<SongLabel song={postSong} />);
    expect(screen.getByRole("link", { name: "Song: Sunrise by Ada. Open the song" })).toHaveAttribute("href", `/channels/song/${song.songId}`);
    rerender(<SongLabel song={null} />);
    expect(screen.getByText("Original sound")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("Post composer: step by step, with a song and a preview", () => {
  it("choose photos, arrange them, add a song, caption, preview full screen, then post with the song", async () => {
    const user = userEvent.setup();
    let n = 0;
    stubFetch({
      "GET /api/auth/me": me,
      "POST /api/uploads/sign": () => signed("image", `beryl/channels/u1/p${++n}`),
      "GET /api/songs/trending": { items: [song] },
      "POST /api/videos": { video: {} },
    });
    const onClose = vi.fn();
    withClient(<PostComposer onClose={onClose} />);

    await screen.findByTestId("composer-step"); // once the account has loaded
    const dialog = screen.getByRole("dialog", { name: "New post" });
    expect(within(dialog).getByTestId("composer-step")).toHaveTextContent("Step 1 of 4: Choose media");
    expect(within(dialog).getByRole("button", { name: /Next/ })).toBeDisabled();

    await user.click(within(dialog).getByRole("tab", { name: "Photos" }));
    fireEvent.change(within(dialog).getByLabelText(/Choose photos/), {
      target: { files: [new File(["a"], "a.jpg", { type: "image/jpeg" }), new File(["b"], "b.jpg", { type: "image/jpeg" })] },
    });
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));

    // Arrange: move the first photo after the second; remove buttons are labelled.
    expect(within(dialog).getByTestId("composer-step")).toHaveTextContent("Step 2 of 4: Arrange");
    const photos = within(dialog).getByRole("list", { name: "Photos" });
    expect(within(photos).getByRole("img", { name: "Photo 1" })).toHaveAttribute("src", "blob:preview-1");
    expect(within(photos).getByRole("button", { name: "Move photo 1 earlier" })).toBeDisabled();
    await user.click(within(photos).getByRole("button", { name: "Move photo 1 later" }));
    expect(within(photos).getByRole("img", { name: "Photo 1" })).toHaveAttribute("src", "blob:preview-2");
    expect(within(photos).getByRole("button", { name: "Remove photo 2" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));

    // Song.
    expect(within(dialog).getByTestId("composer-step")).toHaveTextContent("Step 3 of 4: Add a song");
    await user.click(within(dialog).getByRole("button", { name: "Choose a song" }));
    const picker = await screen.findByRole("dialog", { name: "Add a song" });
    await user.click(await within(picker).findByRole("button", { name: "Use Sunrise" }));
    expect(screen.queryByRole("dialog", { name: "Add a song" })).not.toBeInTheDocument();
    expect(within(dialog).getByTestId("song-clip-editor")).toBeInTheDocument();
    expect(within(dialog).queryByRole("switch", { name: "Mute original sound" })).not.toBeInTheDocument(); // photos
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));

    // Caption, then the preview.
    expect(within(dialog).getByTestId("composer-step")).toHaveTextContent("Step 4 of 4: Caption");
    await user.type(within(dialog).getByLabelText("Caption (optional)"), "Saturday run");
    await user.click(within(dialog).getByRole("button", { name: "Preview" }));

    const preview = screen.getByRole("dialog", { name: "Preview of your post" });
    expect(within(preview).getByText("Saturday run")).toBeInTheDocument();
    expect(within(preview).getByLabelText("Song: Sunrise by Ada")).toBeInTheDocument();
    expect(within(preview).queryByRole("button", { name: /Like/ })).not.toBeInTheDocument(); // no action rail in the preview
    expect(within(preview).getByRole("img", { name: /Photo 1 of 2/ })).toHaveAttribute("src", "blob:preview-2");

    // Back to edit keeps everything; Preview again, then Post.
    await user.click(within(preview).getByRole("button", { name: "Back to edit" }));
    expect(screen.queryByRole("dialog", { name: "Preview of your post" })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Caption (optional)")).toHaveValue("Saturday run");
    await user.click(within(dialog).getByRole("button", { name: "Preview" }));
    const again = screen.getByRole("dialog", { name: "Preview of your post" });
    await waitFor(() => expect(within(again).getByRole("button", { name: "Post" })).toBeEnabled());
    await user.click(within(again).getByRole("button", { name: "Post" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bodyOf("POST", "/api/videos")).toEqual({
      photos: [expect.objectContaining({ publicId: "beryl/channels/u1/p2" }), expect.objectContaining({ publicId: "beryl/channels/u1/p1" })],
      caption: "Saturday run",
      song: { songId: song.songId, startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.3 },
    });
  });

  it("Use this song opens the composer with the song already chosen; Escape in the preview goes back to edit", async () => {
    const user = userEvent.setup();
    stubFetch({ "GET /api/auth/me": me, "POST /api/uploads/sign": signed("video", "beryl/channels/u1/v1") });
    withClient(<PostComposer onClose={() => {}} initialSong={song} />);
    await screen.findByTestId("composer-step"); // once the account has loaded
    const dialog = screen.getByRole("dialog", { name: "New post" });
    fireEvent.change(within(dialog).getByLabelText(/Choose a video/), { target: { files: [new File(["v"], "v.mp4", { type: "video/mp4" })] } });
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    expect(within(dialog).getByText("Sunrise")).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", { name: "Mute original sound" })).toBeInTheDocument(); // a video has its own sound
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    await user.click(within(dialog).getByRole("button", { name: "Preview" }));
    expect(screen.getByRole("dialog", { name: "Preview of your post" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Preview of your post" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New post" })).toBeInTheDocument();
  });
});

const statusItem = (overrides: Partial<StatusItem>): StatusItem => ({
  statusId: "s1",
  type: "image",
  text: null,
  backgroundColor: null,
  media: { url: "https://res.cloudinary.com/demo/image/upload/sample.jpg", width: 800, height: 600, durationSeconds: null },
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  viewed: false,
  ...overrides,
});
const statusAuthor = { userId: "u2", name: "Bo", username: "bo", avatarUrl: null };

describe("Status: songs and preview", () => {
  it("shows the song (linking to its page) on a photo status and keeps it up longer; a video without a song says Original sound", async () => {
    vi.useFakeTimers();
    const postSong: PostSong = { ...song, startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.3 };
    const onClose = vi.fn();
    withClient(
      <StatusViewer
        groups={[{ author: statusAuthor, statuses: [statusItem({ song: postSong })], canReply: true, isMine: false }]}
        startGroup={0}
        startIndex={0}
        onClose={onClose}
      />
    );
    expect(screen.getByRole("link", { name: "Song: Sunrise by Ada. Open the song" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(STATUS_DISPLAY_MS + 500));
    expect(onClose).not.toHaveBeenCalled(); // a photo with a song stays for 15 s
    vi.useRealTimers();
  });

  it("a video status without a song says Original sound", () => {
    withClient(
      <StatusViewer
        groups={[
          {
            author: statusAuthor,
            statuses: [statusItem({ type: "video", media: { url: "https://res.cloudinary.com/demo/video/upload/dog.mp4", width: 1, height: 1, durationSeconds: 10 } })],
            canReply: true,
            isMine: false,
          },
        ]}
        startGroup={0}
        startIndex={0}
        onClose={() => {}}
      />
    );
    expect(screen.getByText("Original sound")).toBeInTheDocument();
  });

  it("the status composer adds a song to a photo, previews it full screen without recording a view, and posts with the song", async () => {
    const user = userEvent.setup();
    stubFetch({
      "GET /api/auth/me": me,
      "POST /api/uploads/sign": signed("image", "beryl/status/u1/s1"),
      "GET /api/songs/trending": { items: [song] },
      "POST /api/status": { status: {} },
    });
    const onDone = vi.fn();
    withClient(<StatusComposer currentUserId="u1" onDone={onDone} />);
    expect(screen.queryByRole("button", { name: "Add a song" })).not.toBeInTheDocument(); // text statuses have no song

    await user.click(screen.getByRole("tab", { name: "Photo" }));
    fireEvent.change(screen.getByLabelText("Choose a photo"), { target: { files: [new File(["p"], "p.jpg", { type: "image/jpeg" })] } });
    await user.click(screen.getByRole("button", { name: "Add a song" }));
    await user.click(await screen.findByRole("button", { name: "Use Sunrise" }));
    expect(screen.getByTestId("song-clip-editor")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Preview" }));
    const viewer = screen.getByRole("dialog", { name: "Ann's status" });
    expect(within(viewer).getByLabelText("Song: Sunrise by Ada")).toBeInTheDocument();
    expect(within(viewer).queryByRole("button", { name: "Delete status" })).not.toBeInTheDocument();
    expect(within(viewer).queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await waitFor(() => expect(within(viewer).getByRole("button", { name: "Post status" })).toBeEnabled());
    await user.click(within(viewer).getByRole("button", { name: "Post status" }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/view"))).toBe(false);
    expect(bodyOf("POST", "/api/status")).toMatchObject({
      type: "image",
      media: expect.objectContaining({ publicId: "beryl/status/u1/s1" }),
      song: { songId: song.songId, startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.3 },
    });
  });
});

describe("Feed: posts with songs", () => {
  const postSong: PostSong = { ...song, startSeconds: 40, clipSeconds: 30, songVolume: 0.8, originalVolume: 0 };
  const base: VideoPost = {
    videoId: "v1",
    kind: "video",
    channel: { userId: "u2", username: "bo", displayName: "Bo", avatarUrl: null },
    url: "https://res.cloudinary.com/demo/video/upload/dog.mp4",
    photos: [],
    posterUrl: "https://res.cloudinary.com/demo/video/upload/so_0/dog.jpg",
    width: 720,
    height: 1280,
    durationSeconds: 20,
    caption: null,
    createdAt: new Date().toISOString(),
    likeCount: 0,
    commentCount: 0,
    viewCount: 0,
    shareCount: 0,
    likedByMe: false,
    isMine: false,
    followingChannel: true,
  };
  const state = { liked: false, likeCount: 0, following: true, shareCount: 0, commentCount: 0, caption: null };
  const noop = () => {};
  const feedPost = (post: VideoPost, active = true) => (
    <FeedPost post={post} state={state} active={active} preload={false} onLike={noop} onFollow={noop} onComments={noop} onShare={noop} onMore={noop} onOpenChannel={noop} onViewed={noop} />
  );
  const songPlaying = () => [...playingEls].some((el) => el.src === song.audioUrl);

  it("plays the song with the video and pauses it with the video; Mute original sound keeps the video silent", async () => {
    const user = userEvent.setup();
    render(feedPost({ ...base, song: postSong }));
    const video = screen.getByTestId("feed-video") as HTMLVideoElement;
    expect(video.muted).toBe(true); // original sound muted under the song
    await waitFor(() => expect(songPlaying()).toBe(true));
    expect(screen.getByRole("link", { name: "Song: Sunrise by Ada. Open the song" })).toHaveAttribute("href", `/channels/song/${song.songId}`);

    // A tap pauses the post, and the song with it.
    await user.pointer([{ keys: "[MouseLeft]", target: screen.getByTestId("post-media") }]);
    await waitFor(() => expect(songPlaying()).toBe(false), { timeout: 2000 });
  });

  it("stops the song when the post leaves the screen", async () => {
    const { rerender } = render(feedPost({ ...base, song: postSong }));
    await waitFor(() => expect(songPlaying()).toBe(true));
    rerender(feedPost({ ...base, song: postSong }, false));
    await waitFor(() => expect(songPlaying()).toBe(false));
  });

  it("a video without a song shows Original sound", () => {
    render(feedPost(base));
    expect(screen.getByText("Original sound")).toBeInTheDocument();
    expect((screen.getByTestId("feed-video") as HTMLVideoElement).muted).toBe(false);
  });

  it("photos with a song play as a slideshow while the song plays", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const photos = [0, 1, 2].map((i) => ({ url: `https://res.cloudinary.com/demo/image/upload/p${i}.jpg`, width: 1, height: 1 }));
    render(feedPost({ ...base, kind: "photos", photos, url: photos[0]!.url, posterUrl: photos[0]!.url, song: postSong }));
    expect(screen.getByRole("img", { name: "Photo 1 of 3 by Bo" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(PHOTO_SLIDE_MS));
    expect(screen.getByRole("img", { name: "Photo 2 of 3 by Bo" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(PHOTO_SLIDE_MS * 2));
    expect(screen.getByRole("img", { name: "Photo 1 of 3 by Bo" })).toBeInTheDocument(); // round again
    expect(songPlaying()).toBe(true);
    expect(screen.getByRole("button", { name: "Turn sound off" })).toBeInTheDocument();
  });
});

describe("Song page", () => {
  it("shows the song, its posts and Use this song; it's an ordinary focused page, not the full-screen feed", async () => {
    const user = userEvent.setup();
    stubFetch({
      [`GET /api/songs/${song.songId}`]: { song, posts: { items: [], nextCursor: null } },
      "GET /api/auth/me": me,
    });
    withClient(<SongPageView songId={song.songId} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Sunrise" })).toBeInTheDocument();
    expect(screen.getByText("No posts with this song yet. Be the first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Channels" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use this song" }));
    await screen.findByTestId("composer-step");
    expect(isImmersiveScreen(`/channels/song/${song.songId}`)).toBe(false);
    expect(isFocusedScreen(`/channels/song/${song.songId}`)).toBe(true);
  });

  it("a song taken out of the library isn't available", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: { code: "not_found", message: "This song isn't available." } }) }))
    );
    withClient(<SongPageView songId={song.songId} />);
    expect(await screen.findByRole("heading", { name: "This song isn't available" })).toBeInTheDocument();
  });
});
