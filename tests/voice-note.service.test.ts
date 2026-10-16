import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Follow } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage, getMessages } from "@/server/services/message.service";
import { createGroup } from "@/server/services/group.service";
import { sendGroupMessage } from "@/server/services/group-message.service";
import { createSignedUpload } from "@/server/services/media.service";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { VOICE_NOTE_MAX_SECONDS } from "@/lib/media-config";
import type { UploadedAssetRef } from "@/types/media";

// Phase C-3: voice notes go through the normal attachment flow, marked as voice notes.

const CLOUD = "beryl-test-cloud";
let duration = 12;
let format = "webm";

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  duration = 12;
  format = "webm";
  vi.mocked(fetchResource).mockReset();
  vi.mocked(fetchResource).mockImplementation(
    async (publicId: string): Promise<CloudinaryResource> => ({
      public_id: publicId,
      resource_type: "video",
      type: "upload",
      bytes: 90_000,
      format,
      duration,
      secure_url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${publicId}.${format}`,
    })
  );
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

let n = 0;
async function makeUser() {
  const id = new Types.ObjectId();
  n++;
  await User.create({ _id: id, email: `${id}@test.dev`, username: `vn${n}_${id.toString().slice(-4)}`, name: `User ${n}` });
  return id;
}

async function friendsChat() {
  const a = await makeUser();
  const b = await makeUser();
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("chat");
  return { a, b, chatId: created.chatId };
}

const voiceRef = (folder: string, over: Partial<UploadedAssetRef> = {}): UploadedAssetRef => ({
  publicId: `${folder}/0f8e2c1a-aaaa-bbbb-cccc-${String(++n).padStart(12, "0")}`,
  resourceType: "video",
  kind: "audio",
  fileName: "voice-note.webm",
  voiceNote: true,
  waveform: [0, 12.6, 50, 100, 140, -5],
  ...over,
});

describe("voice notes", () => {
  it("the browser's recording format (audio/webm) can be signed for a chat", async () => {
    const { a, chatId } = await friendsChat();
    const signed = await createSignedUpload(a, { purpose: "chat_message", targetId: chatId, mimeType: "audio/webm", sizeBytes: 90_000 });
    expect(signed.ok && signed.payload.resourceType).toBe("video");
    expect(signed.ok && signed.payload.fields.allowed_formats).toContain("webm");
  });

  it("is sent as an audio message marked as a voice note, with a cleaned-up waveform and its duration", async () => {
    const { a, b, chatId } = await friendsChat();
    const sent = await sendMessage(chatId, a, { attachments: [voiceRef(`beryl/chats/${chatId}/${a}`)] });
    expect(sent.ok).toBe(true);
    const page = await getMessages(chatId, b);
    const attachment = page.ok ? page.page.items.find((m) => m.attachments.length)!.attachments[0]! : null;
    expect(attachment).toMatchObject({ type: "audio", voiceNote: true, durationSeconds: 12, waveform: [0, 13, 50, 100, 100, 0] });
  });

  it("refuses voice notes over 5 minutes (and deletes the file), and voice notes that aren't audio", async () => {
    const { a, chatId } = await friendsChat();
    duration = VOICE_NOTE_MAX_SECONDS + 30;
    expect(await sendMessage(chatId, a, { attachments: [voiceRef(`beryl/chats/${chatId}/${a}`)] })).toMatchObject({ ok: false, attachmentReason: "too_long" });
    expect(vi.mocked(destroyResource)).toHaveBeenCalled();
    duration = VOICE_NOTE_MAX_SECONDS;
    expect((await sendMessage(chatId, a, { attachments: [voiceRef(`beryl/chats/${chatId}/${a}`)] })).ok).toBe(true);

    vi.mocked(fetchResource).mockImplementation(
      async (publicId: string): Promise<CloudinaryResource> => ({ public_id: publicId, resource_type: "image", type: "upload", bytes: 1000, format: "jpg", width: 10, height: 10, secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg` })
    );
    const imageAsVoice = voiceRef(`beryl/chats/${chatId}/${a}`, { kind: "image", resourceType: "image" });
    expect(await sendMessage(chatId, a, { attachments: [imageAsVoice] })).toMatchObject({ ok: false, attachmentReason: "kind_not_allowed" });
  });

  it("an ordinary audio file stays an audio file, and Safari's mp4 recordings are accepted", async () => {
    const { a, b, chatId } = await friendsChat();
    format = "mp3";
    await sendMessage(chatId, a, { attachments: [voiceRef(`beryl/chats/${chatId}/${a}`, { voiceNote: undefined, waveform: undefined, fileName: "song.mp3" })] });
    format = "mp4";
    expect((await sendMessage(chatId, a, { attachments: [voiceRef(`beryl/chats/${chatId}/${a}`, { fileName: "voice-note.m4a" })] })).ok).toBe(true);
    const page = await getMessages(chatId, b);
    const byName = new Map(page.ok ? page.page.items.map((m) => [m.attachments[0]?.fileName, m.attachments[0]?.voiceNote ?? false]) : []);
    expect(byName.get("song.mp3")).toBe(false);
    expect(byName.get("voice-note.m4a")).toBe(true);
  });

  it("works in group chats too", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    const group = await createGroup(a, { name: "Voice", memberIds: [b] });
    if (!group.ok) throw new Error("group");
    const sent = await sendGroupMessage(group.groupId, a, { attachments: [voiceRef(`beryl/groups/${group.groupId}/messages/${a}`)] });
    expect(sent.ok && sent.message.attachments[0]).toMatchObject({ voiceNote: true, type: "audio" });
  });
});
