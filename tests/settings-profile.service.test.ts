import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { getCurrentUserId } from "@/server/lib/session";
import { createSignedUpload } from "@/server/services/media.service";
import { setProfilePhoto, removeProfilePhoto, setChannelPhoto, removeChannelPhoto, ownPhotoPublicId } from "@/server/services/profile-photo.service";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { PROFILE_PHOTO_MAX_BYTES } from "@/lib/media-config";
import * as profilePhotoRoute from "@/app/api/profile/photo/route";
import * as channelPhotoRoute from "@/app/api/channel/photo/route";
import type { UploadedAssetRef } from "@/types/media";

/** Phase 14 — profile and channel photos: signed direct upload, own folder, verified with Cloudinary. */

const CLOUD = "beryl-test-cloud";
const fetchResourceMock = vi.mocked(fetchResource);
let counter = 0;

function imageResource(publicId: string, overrides: Partial<CloudinaryResource> = {}): CloudinaryResource {
  return {
    public_id: publicId,
    resource_type: "image",
    type: "upload",
    bytes: 200_000,
    format: "jpg",
    width: 400,
    height: 400,
    secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg`,
    ...overrides,
  };
}

function ref(folder: string): UploadedAssetRef {
  counter++;
  return { publicId: `${folder}/0f8e2c1a-aaaa-bbbb-cccc-${String(counter).padStart(12, "0")}`, resourceType: "image", kind: "image" };
}

async function makeUser(withChannel = false) {
  const id = new Types.ObjectId();
  const username = `u_${id.toString().slice(-6)}`;
  await User.create({ _id: id, email: `${id}@test.dev`, username, name: "User", phoneNumber: `+1555${id.toString().slice(-7)}`, hasChannel: withChannel });
  if (withChannel) await ChannelProfile.create({ userId: id, username, displayName: "Channel" });
  return id;
}

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  fetchResourceMock.mockReset();
  fetchResourceMock.mockImplementation(async (id: string) => imageResource(id));
  vi.mocked(destroyResource).mockClear();
  vi.mocked(getCurrentUserId).mockReset();
});
afterEach(() => {
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

describe("profile photo", () => {
  it("signs uploads only into your own photo folder, images only, at most 5 MB", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const signed = await createSignedUpload(me, { purpose: "profile_photo", targetId: me.toString(), mimeType: "image/png", sizeBytes: 1000 });
    expect(signed.ok && signed.payload.fields.public_id.startsWith(`beryl/users/${me}/photo/`)).toBe(true);
    expect(await createSignedUpload(me, { purpose: "profile_photo", targetId: other.toString(), mimeType: "image/png", sizeBytes: 1000 })).toMatchObject({ ok: false, category: "forbidden" });
    expect(await createSignedUpload(me, { purpose: "profile_photo", targetId: me.toString(), mimeType: "video/mp4", sizeBytes: 1000 })).toMatchObject({ reason: "kind_not_allowed" });
    expect(await createSignedUpload(me, { purpose: "profile_photo", targetId: me.toString(), mimeType: "image/png", sizeBytes: PROFILE_PHOTO_MAX_BYTES + 1 })).toMatchObject({ reason: "too_large" });
  });

  it("saves a verified photo; replacing it deletes the old file; removing clears it", async () => {
    const me = await makeUser();
    const first = await setProfilePhoto(me, ref(`beryl/users/${me}/photo`));
    expect(first.ok).toBe(true);
    const firstUrl = (await User.findById(me).lean())?.avatarUrl;
    expect(firstUrl).toContain(`beryl/users/${me}/photo/`);

    const second = await setProfilePhoto(me, ref(`beryl/users/${me}/photo`));
    expect(second.ok && second.url).not.toBe(firstUrl);
    expect(vi.mocked(destroyResource)).toHaveBeenCalledWith(ownPhotoPublicId(firstUrl, "profile_photo", me), "image");

    expect(await removeProfilePhoto(me)).toEqual({ ok: true, url: null });
    expect((await User.findById(me).lean())?.avatarUrl).toBeUndefined();
    expect(vi.mocked(destroyResource)).toHaveBeenCalledTimes(2);
  });

  it("rejects the wrong folder — another user's, another purpose's, a group's — before any lookup", async () => {
    const me = await makeUser(true);
    const other = await makeUser();
    for (const folder of [`beryl/users/${other}/photo`, `beryl/channels/${me}/photo`, `beryl/status/${me}`, `beryl/groups/${me}/avatar/${me}`]) {
      expect(await setProfilePhoto(me, ref(folder))).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "invalid_context" });
    }
    expect(fetchResourceMock).not.toHaveBeenCalled();
    expect((await User.findById(me).lean())?.avatarUrl).toBeUndefined();
  });

  it("rejects what Cloudinary says isn't an acceptable image", async () => {
    const me = await makeUser();
    fetchResourceMock.mockImplementationOnce(async (id: string) => imageResource(id, { bytes: PROFILE_PHOTO_MAX_BYTES + 1 }));
    expect(await setProfilePhoto(me, ref(`beryl/users/${me}/photo`))).toMatchObject({ attachmentReason: "too_large" });
    expect(await setProfilePhoto(me, { ...ref(`beryl/users/${me}/photo`), kind: "video", resourceType: "video" })).toMatchObject({ attachmentReason: "kind_not_allowed" });
    expect((await User.findById(me).lean())?.avatarUrl).toBeUndefined();
  });

  it("never deletes a file outside your own photo folder", () => {
    const me = new Types.ObjectId();
    expect(ownPhotoPublicId(`https://res.cloudinary.com/x/image/upload/v1/beryl/users/${me}/photo/abc-123.jpg`, "profile_photo", me)).toBe(`beryl/users/${me}/photo/abc-123`);
    expect(ownPhotoPublicId(`https://res.cloudinary.com/x/image/upload/v1/beryl/users/${new Types.ObjectId()}/photo/abc.jpg`, "profile_photo", me)).toBeNull();
    expect(ownPhotoPublicId("https://cdn.example.com/a.jpg", "profile_photo", me)).toBeNull();
  });
});

describe("channel photo", () => {
  it("needs a channel; verifies into its own folder; can be removed", async () => {
    const noChannel = await makeUser();
    expect(await setChannelPhoto(noChannel, ref(`beryl/channels/${noChannel}/photo`))).toEqual({ ok: false, reason: "no_channel" });
    expect(await createSignedUpload(noChannel, { purpose: "channel_photo", targetId: noChannel.toString(), mimeType: "image/png", sizeBytes: 1000 })).toMatchObject({ ok: false });

    const me = await makeUser(true);
    expect(await setChannelPhoto(me, ref(`beryl/users/${me}/photo`))).toMatchObject({ attachmentReason: "invalid_context" });
    expect(await setChannelPhoto(me, ref(`beryl/channels/${me}/videos`))).toMatchObject({ attachmentReason: "invalid_context" });
    const set = await setChannelPhoto(me, ref(`beryl/channels/${me}/photo`));
    expect(set.ok).toBe(true);
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.avatarUrl).toContain(`beryl/channels/${me}/photo/`);
    expect((await User.findById(me).lean())?.avatarUrl).toBeUndefined();

    await removeChannelPhoto(me);
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.avatarUrl).toBeUndefined();
  });
});

describe("routes", () => {
  it("PUT and DELETE act on the signed-in user only", async () => {
    const me = await makeUser(true);
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const put = (route: typeof profilePhotoRoute, asset: unknown) =>
      route.PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ asset }) }) as never);

    expect((await put(profilePhotoRoute, ref(`beryl/users/${me}/photo`))).status).toBe(200);
    expect((await put(channelPhotoRoute, ref(`beryl/channels/${me}/photo`))).status).toBe(200);
    const wrong = await put(profilePhotoRoute, ref(`beryl/channels/${me}/photo`));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.code).toBe("invalid_context");
    expect((await put(profilePhotoRoute, { publicId: "https://evil.example/x.jpg", resourceType: "image", kind: "image" })).status).toBe(400);

    expect(await (await profilePhotoRoute.DELETE()).json()).toEqual({ avatarUrl: null });
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await channelPhotoRoute.DELETE()).status).toBe(401);
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.avatarUrl).toBeTruthy();
  });
});
