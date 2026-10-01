import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MessageBubble } from "@/components/chat/message-bubble";
import { MessageComposer } from "@/components/chat/message-composer";
import { GroupAvatarUploader } from "@/components/group/group-avatar-uploader";
import type { AttachmentView, SignedUploadPayload } from "@/types/media";

const createdAt = new Date().toISOString();

function attachment(overrides: Partial<AttachmentView>): AttachmentView {
  return {
    url: "https://res.cloudinary.com/demo/image/upload/v1/beryl/x.jpg",
    type: "image",
    width: 800,
    height: 600,
    durationSeconds: null,
    sizeBytes: 2048,
    fileName: "x.jpg",
    ...overrides,
  };
}

describe("MessageBubble attachments", () => {
  it("renders an image attachment and no empty text paragraph when there's no caption", () => {
    const { container } = render(
      <MessageBubble message={{ text: null, createdAt, attachments: [attachment({ fileName: "beach.jpg" })] }} isMine={false} status="sent" />
    );
    expect(screen.getByRole("img", { name: "beach.jpg" })).toBeInTheDocument();
    expect(container.querySelector("p.whitespace-pre-wrap")).toBeNull();
  });

  it("renders a caption alongside the attachment", () => {
    render(<MessageBubble message={{ text: "look!", createdAt, attachments: [attachment({})] }} isMine status="sent" />);
    expect(screen.getByText("look!")).toBeInTheDocument();
  });

  it("renders video and audio players", () => {
    const { container } = render(
      <MessageBubble
        message={{
          text: null,
          createdAt,
          attachments: [
            attachment({ type: "video", url: "https://res.cloudinary.com/demo/video/upload/v1/a.mp4" }),
          ],
        }}
        isMine={false}
        status="sent"
      />
    );
    expect(container.querySelector("video")).toHaveAttribute("src", "https://res.cloudinary.com/demo/video/upload/v1/a.mp4");

    const { container: audioContainer } = render(
      <MessageBubble
        message={{ text: null, createdAt, attachments: [attachment({ type: "audio", url: "https://res.cloudinary.com/demo/video/upload/v1/a.mp3" })] }}
        isMine={false}
        status="sent"
      />
    );
    expect(audioContainer.querySelector("audio")).toBeInTheDocument();
  });

  it("renders a file as a download link with name and size", () => {
    render(
      <MessageBubble
        message={{ text: null, createdAt, attachments: [attachment({ type: "file", fileName: "report.pdf", sizeBytes: 3 * 1024 * 1024, url: "https://res.cloudinary.com/demo/raw/upload/v1/r.pdf" })] }}
        isMine={false}
        status="sent"
      />
    );
    const link = screen.getByRole("link", { name: /report\.pdf/ });
    expect(link).toHaveAttribute("href", "https://res.cloudinary.com/demo/raw/upload/v1/r.pdf");
    expect(screen.getByText("3.0 MB")).toBeInTheDocument();
  });
});

// Minimal XHR fake: records the POST and immediately "succeeds" with the signed public_id.
class FakeXHR {
  static lastUrl: string | null = null;
  static lastBody: FormData | null = null;
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private url = "";
  open(_method: string, url: string) {
    this.url = url;
  }
  abort() {}
  send(body: FormData) {
    FakeXHR.lastUrl = this.url;
    FakeXHR.lastBody = body;
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
      this.status = 200;
      this.responseText = JSON.stringify({ public_id: body.get("public_id") });
      this.onload?.();
    }, 0);
  }
}

const signedPayload: SignedUploadPayload = {
  uploadUrl: "https://api.cloudinary.com/v1_1/demo/image/upload",
  kind: "image",
  resourceType: "image",
  fields: { api_key: "key", timestamp: 1, signature: "sig", public_id: "beryl/chats/c1/u1/abc", allowed_formats: "jpg,png,gif,webp" },
};

describe("MessageComposer attachments", () => {
  beforeEach(() => {
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () => (url === "/api/uploads/sign" ? signedPayload : { sent: true }),
      }))
    );
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows no attach button unless an uploadContext is given (text-only composer unchanged)", () => {
    render(<MessageComposer chatId="c1" onSend={() => {}} />);
    expect(screen.queryByRole("button", { name: "Attach file" })).not.toBeInTheDocument();
  });

  it("shows an error for an unsupported file and never requests a signature", async () => {
    render(<MessageComposer chatId="c1" onSend={() => {}} uploadContext={{ purpose: "chat_message", targetId: "c1" }} />);
    const input = screen.getByTestId("attachment-input");
    fireEvent.change(input, { target: { files: [new File(["x"], "virus.exe", { type: "application/x-msdownload" })] } });

    expect(await screen.findByRole("alert")).toHaveTextContent("That file type isn't supported.");
    expect(global.fetch).not.toHaveBeenCalledWith("/api/uploads/sign", expect.anything());
  });

  it("signs, uploads directly to Cloudinary, then sends the asset reference with the caption", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<MessageComposer chatId="c1" onSend={onSend} uploadContext={{ purpose: "chat_message", targetId: "c1" }} />);

    fireEvent.change(screen.getByTestId("attachment-input"), {
      target: { files: [new File(["img"], "cat.png", { type: "image/png" })] },
    });

    expect(await screen.findByText("Ready to send")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/uploads/sign", expect.objectContaining({ method: "POST" }));
    expect(FakeXHR.lastUrl).toBe(signedPayload.uploadUrl);
    expect(FakeXHR.lastBody?.get("signature")).toBe("sig");
    expect(FakeXHR.lastBody?.get("file")).toBeInstanceOf(File);

    await user.type(screen.getByLabelText("Type a message"), "my cat");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledWith("my cat", [
      { publicId: "beryl/chats/c1/u1/abc", resourceType: "image", kind: "image", fileName: "cat.png" },
    ]);
    await waitFor(() => expect(screen.queryByText("Ready to send")).not.toBeInTheDocument());
  });

  it("allows sending an attachment with no caption", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<MessageComposer chatId="c1" onSend={onSend} uploadContext={{ purpose: "chat_message", targetId: "c1" }} />);
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    fireEvent.change(screen.getByTestId("attachment-input"), {
      target: { files: [new File(["img"], "cat.png", { type: "image/png" })] },
    });
    await screen.findByText("Ready to send");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSend).toHaveBeenCalledWith("", [expect.objectContaining({ kind: "image" })]);
  });

  it("surfaces a signing failure (e.g. forbidden) as an upload error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: { message: "You don't have permission to do that.", code: "not_participant" } }),
      }))
    );
    render(<MessageComposer chatId="c1" onSend={() => {}} uploadContext={{ purpose: "chat_message", targetId: "c1" }} />);
    fireEvent.change(screen.getByTestId("attachment-input"), {
      target: { files: [new File(["img"], "cat.png", { type: "image/png" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to do that.");
  });
});

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("GroupAvatarUploader", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hides the change-photo control from users who can't change group info", () => {
    renderWithQueryClient(<GroupAvatarUploader groupId="g1" name="Team" avatarUrl={null} canChange={false} />);
    expect(screen.queryByRole("button", { name: /Change photo/ })).not.toBeInTheDocument();
  });

  it("uploads, then PUTs the asset reference to the avatar route", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    const avatarPayload: SignedUploadPayload = {
      ...signedPayload,
      fields: { ...signedPayload.fields, public_id: "beryl/groups/g1/avatar/u1/abc" },
    };
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url === "/api/uploads/sign" ? avatarPayload : { groupId: "g1", avatarUrl: "https://res.cloudinary.com/demo/x.jpg" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderWithQueryClient(<GroupAvatarUploader groupId="g1" name="Team" avatarUrl={null} canChange />);
    expect(screen.getByRole("button", { name: /Change photo/ })).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("group-avatar-input"), {
      target: { files: [new File(["img"], "logo.png", { type: "image/png" })] },
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/groups/g1/avatar", expect.objectContaining({ method: "PUT" }));
    });
    const putCall = fetchMock.mock.calls.find(([url]) => url === "/api/groups/g1/avatar") as unknown as [string, RequestInit];
    expect(JSON.parse(putCall[1].body as string)).toEqual({
      asset: { publicId: "beryl/groups/g1/avatar/u1/abc", resourceType: "image", kind: "image", fileName: "logo.png" },
    });
  });

  it("rejects a non-image before uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderWithQueryClient(<GroupAvatarUploader groupId="g1" name="Team" avatarUrl={null} canChange />);
    fireEvent.change(screen.getByTestId("group-avatar-input"), {
      target: { files: [new File(["v"], "clip.mp4", { type: "video/mp4" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an image file.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
