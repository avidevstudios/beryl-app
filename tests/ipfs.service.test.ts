import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { ChannelVideo } from "@/models/ChannelVideo";
import { ipfsView, onPostGone, pinPost } from "@/server/services/ipfs/ipfs.service";
import { gatewayUrl, setIpfsPinnerForTests, type IpfsPinner } from "@/server/services/ipfs/pinner";
import { decryptMedia, encryptMedia } from "@/server/services/ipfs/content-crypto";

/**
 * Phase W-2: posts on IPFS (against a fake pinning service), and the
 * encryption of paid media.
 */
class FakePinner implements IpfsPinner {
  name = "Fake";
  pinned = new Map<string, { bytes: Uint8Array; mime: string; name: string }>();
  unpinned: string[] = [];
  fail = false;
  n = 0;
  async pin(file: { bytes: Uint8Array; name: string; mime: string }) {
    if (this.fail) throw new (await import("@/server/services/ipfs/pinner")).IpfsError("The IPFS pinning service refused the upload (500).");
    this.n += 1;
    const pinId = `pin-${this.n}`;
    this.pinned.set(pinId, file);
    return { cid: `bafy${this.n}`, pinId, size: file.bytes.length };
  }
  async unpin(pinId: string) {
    this.unpinned.push(pinId);
    this.pinned.delete(pinId);
  }
}

let pinner: FakePinner;
const PHOTO = "https://res.cloudinary.com/demo/image/upload/v1/beryl/a.jpg";

beforeEach(() => {
  pinner = new FakePinner();
  setIpfsPinnerForTests(pinner);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url.startsWith("https://res.cloudinary.com/") ? new Response(new Uint8Array([1, 2, 3]), { status: 200 }) : new Response(null, { status: 404 })))
  );
});

afterEach(() => {
  setIpfsPinnerForTests(undefined);
  vi.unstubAllGlobals();
});

async function photoPost(extra: Record<string, unknown> = {}) {
  const author = await User.create({ email: `ipfs${Date.now()}${Math.random()}@example.test`, name: "Ada", username: `ipfs${Math.floor(Math.random() * 1e8)}` });
  return ChannelVideo.create({ authorId: author._id, kind: "photos", photos: [{ url: PHOTO, publicId: "a" }], caption: "Sunset", ...extra });
}

describe("posts on IPFS", () => {
  it("pins each file and a metadata JSON with no personal data, and shows the CIDs with gateway links", async () => {
    const post = await photoPost();
    const ipfs = await pinPost("channel_post", post._id);
    expect(ipfs).toMatchObject({ status: "pinned", metadataCid: "bafy2", files: [{ cid: "bafy1", mime: "image/jpeg", size: 3 }] });
    const meta = JSON.parse(new TextDecoder().decode([...pinner.pinned.values()].find((f) => f.mime === "application/json")!.bytes));
    expect(meta).toMatchObject({ schema: "beryl.post.v1", type: "channel_post", text: "Sunset", media: [{ cid: "bafy1" }] });
    expect(JSON.stringify(meta)).not.toContain(post.authorId.toString());
    expect(ipfsView(ipfs)).toMatchObject({ metadataUrl: gatewayUrl("bafy2"), files: [{ cid: "bafy1", url: "https://ipfs.io/ipfs/bafy1" }] });
    // Pinning again does nothing.
    await pinPost("channel_post", post._id);
    expect(pinner.n).toBe(2);
  });

  it("deleting a post unpins everything it had", async () => {
    const post = await photoPost();
    const ipfs = await pinPost("channel_post", post._id);
    await onPostGone("channel_post", post._id, ipfs, null);
    expect(pinner.unpinned.sort()).toEqual(["pin-1", "pin-2"]);
    expect((await ChannelVideo.findById(post._id).lean())!.ipfs!.status).toBe("unpinned");
  });

  it("a failed pin is recorded, and nothing half-pinned is left behind", async () => {
    const post = await ChannelVideo.create({
      authorId: new Types.ObjectId(),
      kind: "photos",
      photos: [
        { url: PHOTO, publicId: "a" },
        { url: "https://res.cloudinary.com/demo/image/upload/b.png", publicId: "b" },
      ],
    });
    const real = pinner.pin.bind(pinner);
    let calls = 0;
    pinner.pin = async (f) => {
      calls += 1;
      if (calls === 2) throw new (await import("@/server/services/ipfs/pinner")).IpfsError("The IPFS pinning service refused the upload (500).");
      return real(f);
    };
    const ipfs = await pinPost("channel_post", post._id);
    expect(ipfs).toMatchObject({ status: "failed", error: expect.stringContaining("refused"), tries: 1 });
    expect(pinner.unpinned).toEqual(["pin-1"]);
  });

  it("without a pinning service, posts wait and say why; paid posts are never pinned in the clear; only media uploaded here is fetched", async () => {
    setIpfsPinnerForTests(null);
    const post = await photoPost();
    expect(await pinPost("channel_post", post._id)).toMatchObject({ status: "pending", error: expect.stringContaining("PINATA_JWT") });
    setIpfsPinnerForTests(pinner);
    const paid = await photoPost({ paidPostId: new Types.ObjectId() });
    await pinPost("channel_post", paid._id);
    expect(pinner.n).toBe(0);
    const outside = await ChannelVideo.create({ authorId: new Types.ObjectId(), kind: "photos", photos: [{ url: "https://evil.example/x.jpg", publicId: "x" }] });
    expect(await pinPost("channel_post", outside._id)).toMatchObject({ status: "failed", error: expect.stringContaining("Only media uploaded here") });
  });
});

describe("paid media encryption", () => {
  it("round-trips, and refuses any change to the file, the key, the post or the position", () => {
    const plain = Buffer.from("the full video");
    const e = encryptMedia(plain, "post1", 0);
    expect(e.ciphertext.includes(plain)).toBe(false);
    expect(decryptMedia(e.ciphertext, e, "post1", 0).equals(plain)).toBe(true);
    const flipped = Buffer.from(e.ciphertext);
    flipped[0]! ^= 1;
    expect(() => decryptMedia(flipped, e, "post1", 0)).toThrow();
    expect(() => decryptMedia(e.ciphertext, e, "post2", 0)).toThrow();
    expect(() => decryptMedia(e.ciphertext, e, "post1", 1)).toThrow();
    const other = encryptMedia(plain, "post1", 0);
    expect(() => decryptMedia(e.ciphertext, { iv: e.iv, wrappedKey: other.wrappedKey }, "post1", 0)).toThrow();
  });

  it("uses IPFS_CONTENT_KEY when set, and refuses to run in production without it", () => {
    vi.stubEnv("IPFS_CONTENT_KEY", "11".repeat(32));
    const e = encryptMedia(Buffer.from("x"), "p", 0);
    vi.stubEnv("IPFS_CONTENT_KEY", "22".repeat(32));
    expect(() => decryptMedia(e.ciphertext, e, "p", 0)).toThrow();
    vi.stubEnv("IPFS_CONTENT_KEY", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => encryptMedia(Buffer.from("x"), "p", 0)).toThrow(/IPFS_CONTENT_KEY/);
    vi.unstubAllEnvs();
  });
});
