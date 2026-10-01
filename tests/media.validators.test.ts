import { describe, it, expect } from "vitest";
import { sendMessageSchema } from "@/validators/chat";
import { sendGroupMessageSchema, updateGroupSchema, createGroupSchema } from "@/validators/group";
import { signUploadSchema, groupAvatarSchema } from "@/validators/media";
import { validateFileForPurpose } from "@/lib/media-upload";
import { ALLOWED_FORMATS_FOR_KIND, MAX_ATTACHMENTS_PER_MESSAGE } from "@/lib/media-config";

const ref = { publicId: "beryl/chats/abc/def/0f8e2c1a", resourceType: "image", kind: "image", fileName: "a.jpg" };

describe("sendMessageSchema (Phase 7)", () => {
  it("still accepts a text-only message and trims it", () => {
    const parsed = sendMessageSchema.safeParse({ text: "  hi  " });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.text).toBe("hi");
  });

  it("still rejects an empty or whitespace-only message with the original error", () => {
    for (const body of [{ text: "" }, { text: "   " }, {}]) {
      const parsed = sendMessageSchema.safeParse(body);
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.errors[0]?.message).toBe("Message can't be empty.");
    }
  });

  it("accepts attachments without text, and with a caption", () => {
    expect(sendMessageSchema.safeParse({ attachments: [ref] }).success).toBe(true);
    expect(sendMessageSchema.safeParse({ text: "caption", attachments: [ref] }).success).toBe(true);
  });

  it("strips client-supplied url/size/dimension fields from attachment refs", () => {
    const parsed = sendMessageSchema.safeParse({
      attachments: [{ ...ref, url: "https://evil.example.com/x.jpg", sizeBytes: 1, width: 1, height: 1 }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.attachments?.[0]).toEqual(ref);
  });

  it("rejects too many attachments, unknown kinds, and malformed public ids", () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => ref);
    expect(sendMessageSchema.safeParse({ attachments: many }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ attachments: [{ ...ref, kind: "contact" }] }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ attachments: [{ ...ref, publicId: "a b?c" }] }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ attachments: [{ ...ref, resourceType: "authenticated" }] }).success).toBe(false);
  });

  it("is the same contract for group messages", () => {
    expect(sendGroupMessageSchema.safeParse({ attachments: [ref] }).success).toBe(true);
    expect(sendGroupMessageSchema.safeParse({ text: " " }).success).toBe(false);
  });
});

describe("group schemas no longer accept a raw avatarUrl", () => {
  it("drops avatarUrl from create/update bodies (avatar changes go through the verified avatar route)", () => {
    const update = updateGroupSchema.safeParse({ name: "New", avatarUrl: "https://evil.example.com/x.jpg" });
    expect(update.success).toBe(true);
    if (update.success) expect(update.data).not.toHaveProperty("avatarUrl");

    const create = createGroupSchema.safeParse({ name: "G", memberIds: [], avatarUrl: "https://evil.example.com/x.jpg" });
    expect(create.success).toBe(true);
    if (create.success) expect(create.data).not.toHaveProperty("avatarUrl");
  });

  it("groupAvatarSchema requires an asset reference", () => {
    expect(groupAvatarSchema.safeParse({ asset: ref }).success).toBe(true);
    expect(groupAvatarSchema.safeParse({ avatarUrl: "https://res.cloudinary.com/x.jpg" }).success).toBe(false);
  });
});

describe("signUploadSchema", () => {
  it("requires a known purpose, a 24-char target id and a positive size", () => {
    const valid = { purpose: "chat_message", targetId: "a".repeat(24), mimeType: "image/png", sizeBytes: 10 };
    expect(signUploadSchema.safeParse(valid).success).toBe(true);
    expect(signUploadSchema.safeParse({ ...valid, purpose: "profile_avatar" }).success).toBe(false);
    expect(signUploadSchema.safeParse({ ...valid, targetId: "short" }).success).toBe(false);
    expect(signUploadSchema.safeParse({ ...valid, sizeBytes: 0 }).success).toBe(false);
  });
});

describe("validateFileForPurpose (client pre-check)", () => {
  const file = (type: string, size: number, name = "f") => new File([new Uint8Array(size)], name, { type });

  it("classifies supported files by MIME type", () => {
    expect(validateFileForPurpose(file("image/png", 10), "chat_message")).toEqual({ ok: true, kind: "image" });
    expect(validateFileForPurpose(file("video/mp4", 10), "group_message")).toEqual({ ok: true, kind: "video" });
    expect(validateFileForPurpose(file("audio/mpeg", 10), "chat_message")).toEqual({ ok: true, kind: "audio" });
    expect(validateFileForPurpose(file("application/pdf", 10), "chat_message")).toEqual({ ok: true, kind: "file" });
  });

  it("rejects unsupported types, empty files, non-images for avatars, and oversize files", () => {
    expect(validateFileForPurpose(file("application/x-msdownload", 10), "chat_message").ok).toBe(false);
    expect(validateFileForPurpose(file("image/png", 0), "chat_message").ok).toBe(false);
    expect(validateFileForPurpose(file("video/mp4", 10), "group_avatar")).toEqual({ ok: false, message: "Choose an image file." });
    expect(validateFileForPurpose(file("image/png", 6 * 1024 * 1024), "group_avatar").ok).toBe(false);
  });

  it("derives per-kind format allow-lists from the MIME table", () => {
    expect(ALLOWED_FORMATS_FOR_KIND.image).toEqual(["jpg", "png", "gif", "webp"]);
    expect(ALLOWED_FORMATS_FOR_KIND.file).toContain("pdf");
  });
});
