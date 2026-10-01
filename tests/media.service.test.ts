import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "crypto";
import { Types } from "mongoose";

// Cloudinary is mocked at its single seam (server/services/media/cloudinary.ts):
// network calls (Admin API lookup, destroy) are fakes, while signing and
// credential handling stay REAL so the signature itself is tested.
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Group } from "@/models/Group";
import { Message } from "@/models/Message";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage, getMessages } from "@/server/services/message.service";
import { sendGroupMessage, getGroupMessages } from "@/server/services/group-message.service";
import { createGroup, updateGroupInfo, updateGroupAvatar, getGroupInfo } from "@/server/services/group.service";
import {
  createSignedUpload,
  verifyUploadedAsset,
  verifyMessageAttachments,
  uploadFolderFor,
  sanitizeFileName,
} from "@/server/services/media.service";
import { fetchResource, destroyResource, CloudinaryNotFoundError, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { getLastCapturedRealtimeEvent, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import type { UploadedAssetRef } from "@/types/media";

const CLOUD = "beryl-test-cloud";
const API_KEY = "123456789012345";
const API_SECRET = "test-api-secret-never-sent-to-browser";

const fetchResourceMock = vi.mocked(fetchResource);
const destroyResourceMock = vi.mocked(destroyResource);

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = API_KEY;
  process.env.CLOUDINARY_API_SECRET = API_SECRET;
  fetchResourceMock.mockReset();
  destroyResourceMock.mockClear();
});

afterEach(() => {
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
    phoneNumber: `+1555${id.toString().slice(-7)}`,
  });
  return id;
}

async function makeFriendChat() {
  const a = await makeUser();
  const b = await makeUser();
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("expected chat creation to succeed in test setup");
  return { a, b, chatId: created.chatId };
}

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = []) {
  const created = await createGroup(creator, { name: "Media Group", memberIds: members });
  if (!created.ok) throw new Error("expected group creation to succeed in test setup");
  return created.groupId;
}

/** A Cloudinary Admin API record for `ref`, with overrides — what fetchResource would return for a valid upload. */
function resourceFor(ref: UploadedAssetRef, overrides: Partial<CloudinaryResource> = {}): CloudinaryResource {
  const base: CloudinaryResource = {
    public_id: ref.publicId,
    resource_type: ref.resourceType,
    type: "upload",
    bytes: 204800,
    secure_url: `https://res.cloudinary.com/${CLOUD}/${ref.resourceType}/upload/v1/${ref.publicId}`,
  };
  if (ref.kind === "image") Object.assign(base, { format: "jpg", width: 800, height: 600 });
  if (ref.kind === "video") Object.assign(base, { format: "mp4", width: 1280, height: 720, duration: 12.5 });
  if (ref.kind === "audio") Object.assign(base, { format: "mp3", duration: 42 });
  return { ...base, ...overrides };
}

function imageRef(folder: string, overrides: Partial<UploadedAssetRef> = {}): UploadedAssetRef {
  return { publicId: `${folder}/0f8e2c1a-aaaa-bbbb-cccc-123456789abc`, resourceType: "image", kind: "image", fileName: "photo.jpg", ...overrides };
}

function expectedSignature(params: Record<string, string | number>): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(toSign + API_SECRET).digest("hex");
}

// ---------------------------------------------------------------------------
// Signing
// ---------------------------------------------------------------------------

describe("createSignedUpload", () => {
  it("returns not_configured when Cloudinary credentials are missing", async () => {
    delete process.env.CLOUDINARY_API_SECRET;
    const { a, chatId } = await makeFriendChat();
    const result = await createSignedUpload(a, { purpose: "chat_message", targetId: chatId, mimeType: "image/png", sizeBytes: 1000 });
    expect(result).toEqual({ ok: false, category: "unavailable", reason: "not_configured" });
  });

  it("signs a chat image upload pinned to the chat+uploader folder, with a valid signature and no secret", async () => {
    const { a, chatId } = await makeFriendChat();
    const result = await createSignedUpload(a, { purpose: "chat_message", targetId: chatId, mimeType: "image/png", sizeBytes: 5000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { payload } = result;
    expect(payload.kind).toBe("image");
    expect(payload.resourceType).toBe("image");
    expect(payload.uploadUrl).toBe(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`);
    expect(payload.fields.api_key).toBe(API_KEY);
    expect(payload.fields.public_id.startsWith(`beryl/chats/${chatId}/${a.toString()}/`)).toBe(true);
    expect(payload.fields.allowed_formats).toBe("jpg,png,gif,webp");

    expect(payload.fields.signature).toBe(
      expectedSignature({
        allowed_formats: payload.fields.allowed_formats!,
        public_id: payload.fields.public_id,
        timestamp: payload.fields.timestamp,
      })
    );
    expect(JSON.stringify(payload)).not.toContain(API_SECRET);
  });

  it("signs a raw file upload with the extension in the public_id and no allowed_formats", async () => {
    const { a, chatId } = await makeFriendChat();
    const result = await createSignedUpload(a, {
      purpose: "chat_message",
      targetId: chatId,
      mimeType: "application/pdf",
      sizeBytes: 5000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.kind).toBe("file");
    expect(result.payload.resourceType).toBe("raw");
    expect(result.payload.fields.public_id.endsWith(".pdf")).toBe(true);
    expect(result.payload.fields.allowed_formats).toBeUndefined();
  });

  it("maps audio to Cloudinary's video resource type", async () => {
    const { a, chatId } = await makeFriendChat();
    const result = await createSignedUpload(a, { purpose: "chat_message", targetId: chatId, mimeType: "audio/mpeg", sizeBytes: 5000 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.kind).toBe("audio");
      expect(result.payload.resourceType).toBe("video");
    }
  });

  it("rejects unsupported MIME types and oversized files before authorizing or signing", async () => {
    const { a, chatId } = await makeFriendChat();
    const badType = await createSignedUpload(a, {
      purpose: "chat_message",
      targetId: chatId,
      mimeType: "application/x-msdownload",
      sizeBytes: 100,
    });
    expect(badType).toEqual({ ok: false, category: "invalid", reason: "unsupported_type" });

    const tooBig = await createSignedUpload(a, {
      purpose: "chat_message",
      targetId: chatId,
      mimeType: "image/jpeg",
      sizeBytes: 50 * 1024 * 1024,
    });
    expect(tooBig).toEqual({ ok: false, category: "invalid", reason: "too_large" });
  });

  it("denies signing for a chat the user isn't in", async () => {
    const { chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const result = await createSignedUpload(outsider, { purpose: "chat_message", targetId: chatId, mimeType: "image/png", sizeBytes: 10 });
    expect(result).toEqual({ ok: false, category: "forbidden", reason: "not_participant" });
  });

  it("denies signing into a chat once the other participant has blocked the uploader (reuses canMessage)", async () => {
    const { a, b, chatId } = await makeFriendChat();
    await Block.create({ blockerId: b, blockedId: a });
    const result = await createSignedUpload(a, { purpose: "chat_message", targetId: chatId, mimeType: "image/png", sizeBytes: 10 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.category).toBe("forbidden");
  });

  it("denies group message uploads for non-members and under an admins-only send policy (reuses canSendGroupMessage)", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(creator, [member]);

    const outsiderResult = await createSignedUpload(outsider, {
      purpose: "group_message",
      targetId: groupId,
      mimeType: "image/png",
      sizeBytes: 10,
    });
    expect(outsiderResult).toEqual({ ok: false, category: "forbidden", reason: "not_member" });

    await updateGroupInfo(groupId, creator, { permissions: { whoCanSendMessages: "admins" } });
    const memberResult = await createSignedUpload(member, {
      purpose: "group_message",
      targetId: groupId,
      mimeType: "image/png",
      sizeBytes: 10,
    });
    expect(memberResult).toEqual({ ok: false, category: "forbidden", reason: "insufficient_role" });

    const adminResult = await createSignedUpload(creator, {
      purpose: "group_message",
      targetId: groupId,
      mimeType: "image/png",
      sizeBytes: 10,
    });
    expect(adminResult.ok).toBe(true);
    if (adminResult.ok) {
      expect(adminResult.payload.fields.public_id.startsWith(`beryl/groups/${groupId}/messages/${creator.toString()}/`)).toBe(true);
    }
  });

  it("group avatar: images only, and only for users who can change group info (reuses canChangeGroupInfo)", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);

    const video = await createSignedUpload(creator, { purpose: "group_avatar", targetId: groupId, mimeType: "video/mp4", sizeBytes: 10 });
    expect(video).toEqual({ ok: false, category: "invalid", reason: "kind_not_allowed" });

    // Default whoCanChangeInfo is "admins".
    const asMember = await createSignedUpload(member, { purpose: "group_avatar", targetId: groupId, mimeType: "image/png", sizeBytes: 10 });
    expect(asMember).toEqual({ ok: false, category: "forbidden", reason: "insufficient_role" });

    const asAdmin = await createSignedUpload(creator, { purpose: "group_avatar", targetId: groupId, mimeType: "image/png", sizeBytes: 10 });
    expect(asAdmin.ok).toBe(true);
    if (asAdmin.ok) {
      expect(asAdmin.payload.fields.public_id.startsWith(`beryl/groups/${groupId}/avatar/${creator.toString()}/`)).toBe(true);
    }

    // Avatar has a tighter size cap than a chat image.
    const tooBig = await createSignedUpload(creator, {
      purpose: "group_avatar",
      targetId: groupId,
      mimeType: "image/png",
      sizeBytes: 8 * 1024 * 1024,
    });
    expect(tooBig).toEqual({ ok: false, category: "invalid", reason: "too_large" });
  });
});

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

describe("verifyUploadedAsset", () => {
  const chatId = new Types.ObjectId().toString();
  const uploaderId = new Types.ObjectId().toString();
  const ctx = { purpose: "chat_message" as const, targetId: chatId, uploaderId };
  const folder = uploadFolderFor(ctx);

  it("returns an attachment built from Cloudinary's record, not from anything the client claimed", async () => {
    const ref = imageRef(folder);
    fetchResourceMock.mockResolvedValue(resourceFor(ref, { bytes: 12345, width: 640, height: 480 }));

    const result = await verifyUploadedAsset(ref, ctx);
    expect(result).toEqual({
      ok: true,
      attachment: {
        url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${ref.publicId}`,
        type: "image",
        sizeBytes: 12345,
        width: 640,
        height: 480,
        fileName: "photo.jpg",
      },
    });
    expect(fetchResourceMock).toHaveBeenCalledWith(ref.publicId, "image");
  });

  it("rejects an asset from a different chat, a different uploader, or a different purpose without calling Cloudinary", async () => {
    const otherChat = uploadFolderFor({ ...ctx, targetId: new Types.ObjectId().toString() });
    const otherUser = uploadFolderFor({ ...ctx, uploaderId: new Types.ObjectId().toString() });
    const otherPurpose = uploadFolderFor({ purpose: "group_message", targetId: chatId, uploaderId });

    for (const f of [otherChat, otherUser, otherPurpose]) {
      const result = await verifyUploadedAsset(imageRef(f), ctx);
      expect(result).toEqual({ ok: false, reason: "invalid_context" });
    }
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("rejects path-traversal-style or nested public ids", async () => {
    for (const publicId of [`${folder}/../../other/x`, `${folder}/nested/x`, `${folder}/`]) {
      const result = await verifyUploadedAsset(imageRef(folder, { publicId }), ctx);
      expect(result).toEqual({ ok: false, reason: "invalid_context" });
    }
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("rejects a resourceType that doesn't match the declared kind", async () => {
    const result = await verifyUploadedAsset(imageRef(folder, { resourceType: "raw" }), ctx);
    expect(result).toEqual({ ok: false, reason: "type_mismatch" });
  });

  it("rejects an asset Cloudinary doesn't have", async () => {
    fetchResourceMock.mockRejectedValue(new CloudinaryNotFoundError("missing"));
    const result = await verifyUploadedAsset(imageRef(folder), ctx);
    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  it("reports verification_failed (not success) when the Cloudinary lookup errors", async () => {
    fetchResourceMock.mockRejectedValue(new Error("network down"));
    const result = await verifyUploadedAsset(imageRef(folder), ctx);
    expect(result).toEqual({ ok: false, reason: "verification_failed" });
  });

  it("rejects an oversized stored asset and best-effort deletes it", async () => {
    const ref = imageRef(folder);
    fetchResourceMock.mockResolvedValue(resourceFor(ref, { bytes: 11 * 1024 * 1024 }));
    const result = await verifyUploadedAsset(ref, ctx);
    expect(result).toEqual({ ok: false, reason: "too_large" });
    expect(destroyResourceMock).toHaveBeenCalledWith(ref.publicId, "image");
  });

  it("rejects a stored format outside the kind's allow-list", async () => {
    const ref = imageRef(folder);
    fetchResourceMock.mockResolvedValue(resourceFor(ref, { format: "svg" }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "unsupported_format" });
  });

  it("rejects an audio file claimed as a video (format check per kind)", async () => {
    const ref: UploadedAssetRef = { publicId: `${folder}/abc-123`, resourceType: "video", kind: "video" };
    fetchResourceMock.mockResolvedValue(resourceFor(ref, { format: "mp3" }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "unsupported_format" });
  });

  it("rejects images without valid dimensions or beyond the max dimension", async () => {
    const ref = imageRef(folder);
    fetchResourceMock.mockResolvedValueOnce(resourceFor(ref, { width: undefined }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "invalid_dimensions" });

    fetchResourceMock.mockResolvedValueOnce(resourceFor(ref, { width: 20000 }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "invalid_dimensions" });
  });

  it("rejects videos longer than the configured max duration, and keeps duration for valid ones", async () => {
    const ref: UploadedAssetRef = { publicId: `${folder}/vid-1`, resourceType: "video", kind: "video" };
    fetchResourceMock.mockResolvedValueOnce(resourceFor(ref, { duration: 3600 }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "too_long" });

    fetchResourceMock.mockResolvedValueOnce(resourceFor(ref));
    const ok = await verifyUploadedAsset(ref, ctx);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.attachment.durationSeconds).toBe(12.5);
  });

  it("rejects a record whose secure_url isn't on this Cloudinary account", async () => {
    const ref = imageRef(folder);
    fetchResourceMock.mockResolvedValue(resourceFor(ref, { secure_url: "https://evil.example.com/x.jpg" }));
    expect(await verifyUploadedAsset(ref, ctx)).toEqual({ ok: false, reason: "type_mismatch" });
  });

  it("checks raw files by the extension in the public id", async () => {
    const pdf: UploadedAssetRef = { publicId: `${folder}/doc-1.pdf`, resourceType: "raw", kind: "file", fileName: "report.pdf" };
    fetchResourceMock.mockResolvedValueOnce(resourceFor(pdf));
    const ok = await verifyUploadedAsset(pdf, ctx);
    expect(ok.ok).toBe(true);

    const exe: UploadedAssetRef = { publicId: `${folder}/doc-2.exe`, resourceType: "raw", kind: "file" };
    fetchResourceMock.mockResolvedValueOnce(resourceFor(exe));
    expect(await verifyUploadedAsset(exe, ctx)).toEqual({ ok: false, reason: "unsupported_format" });
  });

  it("returns not_configured when credentials are missing", async () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    expect(await verifyUploadedAsset(imageRef(folder), ctx)).toEqual({ ok: false, reason: "not_configured" });
  });
});

describe("verifyMessageAttachments / sanitizeFileName", () => {
  const ctx = { purpose: "chat_message" as const, targetId: new Types.ObjectId().toString(), uploaderId: new Types.ObjectId().toString() };
  const folder = uploadFolderFor(ctx);

  it("rejects mixed kinds on one message", async () => {
    const result = await verifyMessageAttachments(
      [imageRef(folder), { publicId: `${folder}/a.pdf`, resourceType: "raw", kind: "file" }],
      ctx
    );
    expect(result).toEqual({ ok: false, reason: "mixed_kinds" });
  });

  it("rejects the whole list if any one attachment fails", async () => {
    const good = imageRef(folder);
    const bad = imageRef(folder, { publicId: `${folder}/second-one` });
    fetchResourceMock.mockImplementation(async (publicId) =>
      publicId === good.publicId ? resourceFor(good) : resourceFor(bad, { format: "bmp" })
    );
    expect(await verifyMessageAttachments([good, bad], ctx)).toEqual({ ok: false, reason: "unsupported_format" });
  });

  it("strips paths and control characters from display file names", () => {
    expect(sanitizeFileName("C:\\Users\\me\\secret\\photo.jpg")).toBe("photo.jpg");
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("bad\u0000name\u001f.txt")).toBe("badname.txt");
    expect(sanitizeFileName("   ")).toBeUndefined();
    expect(sanitizeFileName("x".repeat(400))?.length).toBe(255);
  });
});

// ---------------------------------------------------------------------------
// Private messages with attachments
// ---------------------------------------------------------------------------

describe("sendMessage with attachments", () => {
  it("persists a verified image attachment, sets type + lastMessage, bumps unread, and publishes it", async () => {
    clearCapturedRealtimeEvents();
    const { a, b, chatId } = await makeFriendChat();
    const ref = imageRef(uploadFolderFor({ purpose: "chat_message", targetId: chatId, uploaderId: a }));
    fetchResourceMock.mockResolvedValue(resourceFor(ref));

    const result = await sendMessage(chatId, a, { attachments: [ref] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.type).toBe("image");
    expect(result.message.text).toBeNull();
    expect(result.message.attachments).toEqual([
      {
        url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${ref.publicId}`,
        type: "image",
        width: 800,
        height: 600,
        durationSeconds: null,
        sizeBytes: 204800,
        fileName: "photo.jpg",
      },
    ]);

    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage?.type).toBe("image");
    expect(chat?.lastMessage?.text).toBeUndefined();
    expect(chat?.unreadCounts.get(b.toString())).toBe(1);

    const event = getLastCapturedRealtimeEvent();
    expect(event?.channel).toBe(`chat:${chatId}`);
    expect((event?.payload as { attachments?: unknown[] }).attachments).toHaveLength(1);

    const history = await getMessages(chatId, b);
    expect(history.ok).toBe(true);
    if (history.ok) expect(history.page.items[0]?.attachments[0]?.type).toBe("image");
  });

  it("keeps an optional caption alongside the attachment", async () => {
    const { a, chatId } = await makeFriendChat();
    const ref: UploadedAssetRef = {
      publicId: `${uploadFolderFor({ purpose: "chat_message", targetId: chatId, uploaderId: a })}/doc.pdf`,
      resourceType: "raw",
      kind: "file",
      fileName: "notes.pdf",
    };
    fetchResourceMock.mockResolvedValue(resourceFor(ref));

    const result = await sendMessage(chatId, a, { text: "  see attached  ", attachments: [ref] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.type).toBe("file");
    expect(result.message.text).toBe("see attached");
    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage).toMatchObject({ type: "file", text: "see attached" });
  });

  it("persists nothing when an attachment fails verification", async () => {
    const { a, chatId } = await makeFriendChat();
    const ref = imageRef(uploadFolderFor({ purpose: "chat_message", targetId: chatId, uploaderId: a }));
    fetchResourceMock.mockRejectedValue(new CloudinaryNotFoundError("nope"));

    const result = await sendMessage(chatId, a, { text: "hi", attachments: [ref] });
    expect(result).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "not_found" });
    expect(await Message.countDocuments({ chatId })).toBe(0);
    const chat = await Chat.findById(chatId);
    // Mongoose hydrates an empty nested path as {} rather than undefined.
    expect(chat?.lastMessage?.type).toBeUndefined();
  });

  it("rejects an asset the OTHER participant uploaded (uploader-bound folder)", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const bRef = imageRef(uploadFolderFor({ purpose: "chat_message", targetId: chatId, uploaderId: b }));
    const result = await sendMessage(chatId, a, { attachments: [bRef] });
    expect(result).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "invalid_context" });
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("checks participation before contacting Cloudinary", async () => {
    const { chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const ref = imageRef(uploadFolderFor({ purpose: "chat_message", targetId: chatId, uploaderId: outsider }));
    const result = await sendMessage(chatId, outsider, { attachments: [ref] });
    expect(result).toEqual({ ok: false, reason: "not_participant" });
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("still sends text-only messages exactly as before (string and object forms)", async () => {
    const { a, chatId } = await makeFriendChat();
    const asString = await sendMessage(chatId, a, "plain text");
    const asObject = await sendMessage(chatId, a, { text: "object text" });
    expect(asString.ok && asObject.ok).toBe(true);
    if (!asString.ok || !asObject.ok) return;
    expect(asString.message).toMatchObject({ type: "text", text: "plain text", attachments: [] });
    expect(asObject.message).toMatchObject({ type: "text", text: "object text", attachments: [] });
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("rejects a message with neither text nor attachments", async () => {
    const { a, chatId } = await makeFriendChat();
    expect(await sendMessage(chatId, a, { text: "   ", attachments: [] })).toEqual({ ok: false, reason: "empty_text" });
  });
});

// ---------------------------------------------------------------------------
// Group messages with attachments
// ---------------------------------------------------------------------------

describe("sendGroupMessage with attachments", () => {
  it("persists a verified video, updates lastMessage type, increments other members' unread", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const ref: UploadedAssetRef = {
      publicId: `${uploadFolderFor({ purpose: "group_message", targetId: groupId, uploaderId: member })}/clip-1`,
      resourceType: "video",
      kind: "video",
    };
    fetchResourceMock.mockResolvedValue(resourceFor(ref));

    const result = await sendGroupMessage(groupId, member, { attachments: [ref] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.type).toBe("video");
    expect(result.message.attachments[0]).toMatchObject({ type: "video", durationSeconds: 12.5 });

    const group = await Group.findById(groupId);
    expect(group?.lastMessage?.type).toBe("video");

    const history = await getGroupMessages(groupId, creator);
    expect(history.ok).toBe(true);
    if (history.ok) expect(history.page.items[0]?.attachments).toHaveLength(1);
  });

  it("rejects an asset uploaded for a private chat (purpose-bound folder)", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);
    const ref = imageRef(uploadFolderFor({ purpose: "chat_message", targetId: groupId, uploaderId: creator }));
    const result = await sendGroupMessage(groupId, creator, { attachments: [ref] });
    expect(result).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "invalid_context" });
    expect(await Message.countDocuments({ groupId })).toBe(0);
  });

  it("enforces the send policy before verifying attachments", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    await updateGroupInfo(groupId, creator, { permissions: { whoCanSendMessages: "admins" } });
    const ref = imageRef(uploadFolderFor({ purpose: "group_message", targetId: groupId, uploaderId: member }));

    const result = await sendGroupMessage(groupId, member, { attachments: [ref] });
    expect(result).toEqual({ ok: false, reason: "insufficient_role" });
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it("still sends text-only group messages", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);
    const result = await sendGroupMessage(groupId, creator, "hello group");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toMatchObject({ type: "text", text: "hello group", attachments: [] });
  });
});

// ---------------------------------------------------------------------------
// Group avatar
// ---------------------------------------------------------------------------

describe("updateGroupAvatar", () => {
  it("denies a plain member under the default admins-only info policy, without contacting Cloudinary", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const ref = imageRef(uploadFolderFor({ purpose: "group_avatar", targetId: groupId, uploaderId: member }));

    const result = await updateGroupAvatar(groupId, member, ref);
    expect(result).toEqual({ ok: false, reason: "insufficient_role" });
    expect(fetchResourceMock).not.toHaveBeenCalled();
    expect((await Group.findById(groupId))?.avatarUrl).toBeUndefined();
  });

  it("denies a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(creator);
    const ref = imageRef(uploadFolderFor({ purpose: "group_avatar", targetId: groupId, uploaderId: outsider }));
    expect(await updateGroupAvatar(groupId, outsider, ref)).toEqual({ ok: false, reason: "not_member" });
  });

  it("lets an admin set the avatar to the VERIFIED Cloudinary URL", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);
    const ref = imageRef(uploadFolderFor({ purpose: "group_avatar", targetId: groupId, uploaderId: creator }));
    fetchResourceMock.mockResolvedValue(resourceFor(ref));

    const result = await updateGroupAvatar(groupId, creator, ref);
    const expectedUrl = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${ref.publicId}`;
    expect(result).toEqual({ ok: true, avatarUrl: expectedUrl });

    const info = await getGroupInfo(groupId, creator);
    expect(info.ok).toBe(true);
    if (info.ok) {
      expect(info.info.avatarUrl).toBe(expectedUrl);
      expect(info.info.canChangeInfo).toBe(true);
    }
  });

  it("lets a plain member change the avatar when whoCanChangeInfo is 'all'", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    await updateGroupInfo(groupId, creator, { permissions: { whoCanChangeInfo: "all" } });
    const ref = imageRef(uploadFolderFor({ purpose: "group_avatar", targetId: groupId, uploaderId: member }));
    fetchResourceMock.mockResolvedValue(resourceFor(ref));

    const result = await updateGroupAvatar(groupId, member, ref);
    expect(result.ok).toBe(true);
    const info = await getGroupInfo(groupId, member);
    if (info.ok) expect(info.info.canChangeInfo).toBe(true);
  });

  it("rejects a non-image or a message attachment reused as an avatar, leaving the avatar unchanged", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);

    const pdf: UploadedAssetRef = {
      publicId: `${uploadFolderFor({ purpose: "group_avatar", targetId: groupId, uploaderId: creator })}/x.pdf`,
      resourceType: "raw",
      kind: "file",
    };
    expect(await updateGroupAvatar(groupId, creator, pdf)).toEqual({
      ok: false,
      reason: "invalid_attachment",
      attachmentReason: "kind_not_allowed",
    });

    const messageAsset = imageRef(uploadFolderFor({ purpose: "group_message", targetId: groupId, uploaderId: creator }));
    expect(await updateGroupAvatar(groupId, creator, messageAsset)).toEqual({
      ok: false,
      reason: "invalid_attachment",
      attachmentReason: "invalid_context",
    });

    expect((await Group.findById(groupId))?.avatarUrl).toBeUndefined();
  });

  it("reports canChangeInfo false for a plain member under the default policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const info = await getGroupInfo(groupId, member);
    expect(info.ok).toBe(true);
    if (info.ok) expect(info.info.canChangeInfo).toBe(false);
  });
});
