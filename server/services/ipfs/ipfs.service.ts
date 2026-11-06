import { Types } from "mongoose";
import { isDemoAccount } from "@/server/demo/realm";
import { connectToDatabase } from "@/lib/mongodb";
import { ChannelVideo, type IChannelVideo } from "@/models/ChannelVideo";
import { CommunityPost, type ICommunityPost } from "@/models/Community";
import type { IPostIpfs } from "@/models/PostIpfs";
import { gatewayUrl, ipfsPinner, IpfsError } from "@/server/services/ipfs/pinner";

/**
 * Phase W-2: every Channels and Community post also gets a copy on IPFS.
 * Cloudinary keeps delivering the post (fast, with thumbnails); IPFS holds
 * each file and a small metadata JSON under their content IDs (CIDs).
 *
 * - Pinning runs after the post is saved (queuePostPin), so posting never
 *   waits for IPFS. A failure is kept on the post (`ipfs.error`) and
 *   `npm run ipfs:backfill` tries again.
 * - Deleting a post unpins its files (unpinPost). Copies that other people
 *   or gateways pinned can't be removed by anyone; the app says so.
 * - Paid posts are never pinned in the clear: their files go to IPFS
 *   encrypted (server/beryva/creator/paid-posts.service.ts).
 * - The metadata holds the post's text, kind, time and files. Never the
 *   author's account id, email or anything else personal.
 */
export type IpfsPostType = "channel_post" | "community_post";

const FETCH_TIMEOUT_MS = 60_000;
export const IPFS_MAX_FILE_BYTES = 150 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export function mimeFromUrl(url: string): string {
  const ext = /\.([a-z0-9]+)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** Downloads one of Beryl's own Cloudinary files (server side, size-capped). */
export async function fetchMediaBytes(url: string, maxBytes = IPFS_MAX_FILE_BYTES): Promise<Uint8Array> {
  if (!url.startsWith("https://res.cloudinary.com/")) throw new IpfsError("Only media uploaded here can be stored.");
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }).catch(() => null);
  if (!res || !res.ok) throw new IpfsError("Couldn't read the post's media.");
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new IpfsError("The file is too large.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > maxBytes) throw new IpfsError("The file is too large.");
  return bytes;
}

interface PostFiles {
  text: string;
  kind: string;
  createdAt: Date;
  urls: string[];
}

function channelFiles(p: IChannelVideo): PostFiles {
  const urls = p.kind === "photos" ? (p.photos ?? []).map((x) => x.url) : p.media ? [p.media.url] : [];
  return { text: p.caption ?? "", kind: p.kind, createdAt: p.createdAt, urls };
}

function communityFiles(p: ICommunityPost): PostFiles {
  return { text: p.text ?? "", kind: p.mediaKind ?? "text", createdAt: p.createdAt, urls: p.media.map((m) => m.url) };
}

async function loadPost(type: IpfsPostType, id: Types.ObjectId) {
  await connectToDatabase();
  return type === "channel_post" ? ChannelVideo.findById(id) : CommunityPost.findById(id);
}

async function saveIpfs(type: IpfsPostType, id: Types.ObjectId, ipfs: IPostIpfs, onlyIf?: Record<string, unknown>) {
  const filter = { _id: id, ...(onlyIf ?? {}) };
  if (type === "channel_post") await ChannelVideo.updateOne(filter, { $set: { ipfs } });
  else await CommunityPost.updateOne(filter, { $set: { ipfs } });
}

/**
 * Pins one post's files and its metadata. Returns the post's IPFS record.
 * Skips paid posts, deleted posts, reposts and posts already pinned.
 */
export async function pinPost(type: IpfsPostType, postId: string | Types.ObjectId): Promise<IPostIpfs | null> {
  const id = typeof postId === "string" ? new Types.ObjectId(postId) : postId;
  const post = await loadPost(type, id);
  if (!post) return null;
  if (post.paidPostId || post.ipfs?.status === "pinned" || post.ipfs?.status === "private") return post.ipfs ?? null;
  // Phase DEMO: demo accounts are anonymous and deleted after a day; their posts aren't pinned for good on IPFS.
  if (await isDemoAccount(post.authorId)) return post.ipfs ?? null;
  if (type === "community_post") {
    const c = post as ICommunityPost;
    if (c.deletedAt || c.kind === "repost") return null;
  }
  const tries = (post.ipfs?.tries ?? 0) + 1;
  const pinner = ipfsPinner();
  if (!pinner) {
    const ipfs: IPostIpfs = { status: "pending", files: [], tries: post.ipfs?.tries ?? 0, error: "IPFS pinning isn't set up on this server (PINATA_JWT)." };
    await saveIpfs(type, id, ipfs);
    return ipfs;
  }
  const files = type === "channel_post" ? channelFiles(post as IChannelVideo) : communityFiles(post as ICommunityPost);
  const pinned: IPostIpfs["files"] = [];
  try {
    for (const [i, url] of files.urls.entries()) {
      const mime = mimeFromUrl(url);
      const bytes = await fetchMediaBytes(url);
      const p = await pinner.pin({ bytes, mime, name: `beryl-${type}-${id.toString()}-${i}` });
      pinned.push({ cid: p.cid, pinId: p.pinId, mime, size: p.size });
    }
    const metadata = {
      schema: "beryl.post.v1",
      type,
      id: id.toString(),
      kind: files.kind,
      text: files.text,
      createdAt: files.createdAt.toISOString(),
      media: pinned.map((f) => ({ cid: f.cid, mime: f.mime, size: f.size })),
    };
    const json = new TextEncoder().encode(JSON.stringify(metadata));
    const meta = await pinner.pin({ bytes: json, mime: "application/json", name: `beryl-${type}-${id.toString()}.json` });
    const ipfs: IPostIpfs = { status: "pinned", metadataCid: meta.cid, metadataPinId: meta.pinId, files: pinned, pinnedAt: new Date(), error: null, tries };
    // A post deleted (or made paid) while this ran keeps its newer state; what was just pinned is undone.
    const fresh = await loadPost(type, id);
    if (!fresh || fresh.paidPostId || (type === "community_post" && (fresh as ICommunityPost).deletedAt)) {
      await unpinAll([...pinned.map((f) => f.pinId), meta.pinId]);
      return null;
    }
    await saveIpfs(type, id, ipfs);
    return ipfs;
  } catch (err) {
    // Whatever was pinned before the failure is undone, so nothing is left without a record.
    await unpinAll(pinned.map((f) => f.pinId));
    const ipfs: IPostIpfs = { status: "failed", files: [], tries, error: err instanceof IpfsError ? err.message : "Couldn't store the post on IPFS." };
    await saveIpfs(type, id, ipfs);
    if (!(err instanceof IpfsError)) console.error("[ipfs] pinning a post failed", err);
    return ipfs;
  }
}

async function unpinAll(pinIds: (string | null | undefined)[]): Promise<string[]> {
  const pinner = ipfsPinner();
  const failed: string[] = [];
  if (!pinner) return pinIds.filter((x): x is string => Boolean(x));
  for (const pinId of pinIds) {
    if (!pinId) continue;
    try {
      await pinner.unpin(pinId);
    } catch {
      failed.push(pinId);
    }
  }
  return failed;
}

/** Unpins everything a post has on IPFS (called when it's deleted or removed). Never throws. */
export async function unpinPost(type: IpfsPostType, postId: string | Types.ObjectId, ipfs: IPostIpfs | null | undefined): Promise<void> {
  if (!ipfs || ipfs.status === "unpinned" || (ipfs.files.length === 0 && !ipfs.metadataPinId)) return;
  const id = typeof postId === "string" ? new Types.ObjectId(postId) : postId;
  try {
    const failed = await unpinAll([...ipfs.files.map((f) => f.pinId), ipfs.metadataPinId]);
    await connectToDatabase();
    await saveIpfs(type, id, {
      ...ipfs,
      status: failed.length ? "failed" : "unpinned",
      error: failed.length ? `Couldn't unpin: ${failed.join(", ").slice(0, 200)}` : null,
    });
  } catch (err) {
    console.error("[ipfs] unpinning a post failed", err);
  }
}

/** Runs `fn` after the response when inside a request (Next's after()), otherwise right away in the background. */
export function runLater(fn: () => Promise<unknown>): void {
  const safe = () => fn().catch((err) => console.error("[ipfs] background task failed", err));
  import("next/server")
    .then(({ after }) => {
      try {
        after(safe);
      } catch {
        void safe();
      }
    })
    .catch(() => void safe());
}

/** What a new post starts with: waiting for its pin. */
export const PENDING_IPFS: IPostIpfs = { status: "pending", files: [], tries: 0, error: null };

/** Pins a just-created post after the response, so posting never waits for IPFS. */
export function schedulePostPin(type: IpfsPostType, postId: Types.ObjectId): void {
  runLater(() => pinPost(type, postId));
}

/**
 * A post was deleted or removed: its IPFS pins go, and a paid post's
 * encrypted files and preview with them. Never throws.
 */
export async function onPostGone(type: IpfsPostType, postId: Types.ObjectId, ipfs: IPostIpfs | null | undefined, paidPostId: Types.ObjectId | null | undefined): Promise<void> {
  await unpinPost(type, postId, ipfs);
  if (paidPostId) {
    try {
      const { releasePaidPost } = await import("@/server/beryva/creator/paid-posts.service");
      await releasePaidPost(paidPostId);
    } catch (err) {
      console.error("[ipfs] releasing a paid post failed", err);
    }
  }
}

export interface PostIpfsView {
  status: IPostIpfs["status"];
  metadataCid: string | null;
  metadataUrl: string | null;
  files: { cid: string; url: string; mime: string }[];
}

/** What the post screens show ("Stored on IPFS"). Nothing for paid posts' encrypted files. */
export function ipfsView(ipfs: IPostIpfs | null | undefined): PostIpfsView | null {
  if (!ipfs) return null;
  if (ipfs.status === "private") return { status: "private", metadataCid: null, metadataUrl: null, files: [] };
  return {
    status: ipfs.status,
    metadataCid: ipfs.metadataCid ?? null,
    metadataUrl: ipfs.metadataCid ? gatewayUrl(ipfs.metadataCid) : null,
    files: ipfs.status === "pinned" ? ipfs.files.map((f) => ({ cid: f.cid, url: gatewayUrl(f.cid), mime: f.mime })) : [],
  };
}
