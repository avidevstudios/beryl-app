import { randomInt } from "node:crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Report } from "@/models/Misc";
import { ChannelVideo } from "@/models/ChannelVideo";
import { Community, CommunityPost } from "@/models/Community";
import { Takedown, type ITakedown } from "@/models/admin/Takedown";
import { removeVideoByBeryl } from "@/server/services/channel-video.service";
import { removePostByBeryl } from "@/server/services/community-post.service";
import { createSecurityNotification } from "@/server/services/notification.service";
import { audit, adminFail, need, oid, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";

/**
 * Phase A-1: one moderation queue for Beryl, across Channels posts and
 * Community posts, including the reports community moderators sent on
 * ("Send to Beryl"), which come first. Never shows who reported.
 *
 * Actions on content: remove it (the author is told) or keep it (its
 * reports are closed). Actions on the poster (warn, suspend, ban) are the
 * people actions in users.service.ts. Takedown requests (copyright or
 * legal) are logged here and acted on the same way.
 */
export type ContentType = "video" | "community_post";

export interface ContentPreview {
  targetType: ContentType;
  targetId: string;
  exists: boolean;
  author: PersonRef | null;
  text: string | null;
  /** Cloudinary URLs of the photos, or the video. */
  photos: string[];
  video: string | null;
  /** Community posts: the community, and whether its moderators sent it to Beryl. */
  community: { name: string; slug: string } | null;
  /** Where it is in Beryl. */
  href: string | null;
  createdAt: string | null;
}

export interface QueueItem {
  content: ContentPreview;
  reports: number;
  reasons: { reason: string; count: number }[];
  details: string[];
  escalated: boolean;
  firstReportedAt: string;
  lastReportedAt: string;
}

async function previews(targets: { targetType: ContentType; targetId: Types.ObjectId }[]): Promise<Map<string, ContentPreview>> {
  const videoIds = targets.filter((t) => t.targetType === "video").map((t) => t.targetId);
  const postIds = targets.filter((t) => t.targetType === "community_post").map((t) => t.targetId);
  const [videos, posts] = await Promise.all([
    ChannelVideo.find({ _id: { $in: videoIds } }).select("authorId kind caption media photos createdAt").lean(),
    CommunityPost.find({ _id: { $in: postIds } }).select("authorId communityId text mediaKind media deletedAt createdAt").lean(),
  ]);
  const communities = await Community.find({ _id: { $in: posts.map((p) => p.communityId) } }).select("name slug").lean();
  const people = await peopleById([...videos.map((v) => v.authorId), ...posts.map((p) => p.authorId)]);
  const cById = new Map(communities.map((c) => [c._id.toString(), c]));
  const out = new Map<string, ContentPreview>();
  for (const t of targets) {
    const key = `${t.targetType}:${t.targetId}`;
    if (t.targetType === "video") {
      const v = videos.find((x) => x._id.equals(t.targetId));
      out.set(key, {
        targetType: "video",
        targetId: t.targetId.toString(),
        exists: Boolean(v),
        author: v ? (people.get(v.authorId.toString()) ?? null) : null,
        text: v?.caption ?? null,
        photos: v?.kind === "photos" ? (v.photos ?? []).map((p) => p.url) : [],
        video: v?.kind === "video" ? (v.media?.url ?? null) : null,
        community: null,
        href: v ? `/channels/v/${v._id}` : null,
        createdAt: v?.createdAt?.toISOString() ?? null,
      });
    } else {
      const p = posts.find((x) => x._id.equals(t.targetId));
      const c = p ? cById.get(p.communityId.toString()) : undefined;
      const live = Boolean(p && !p.deletedAt);
      out.set(key, {
        targetType: "community_post",
        targetId: t.targetId.toString(),
        exists: live,
        author: p ? (people.get(p.authorId.toString()) ?? null) : null,
        text: live ? (p!.text ?? null) : null,
        photos: live && p!.mediaKind === "photos" ? p!.media.map((m) => m.url) : [],
        video: live && p!.mediaKind === "video" ? (p!.media[0]?.url ?? null) : null,
        community: c ? { name: c.name, slug: c.slug } : null,
        href: c && p ? `/channels/c/${c.slug}/post/${p._id}` : null,
        createdAt: p?.createdAt?.toISOString() ?? null,
      });
    }
  }
  return out;
}

export async function moderationQueue(actor: AdminActor): Promise<{ ok: true; items: QueueItem[] } | AdminFailure> {
  const denied = await need(actor, "moderation.act", "view_moderation");
  if (denied) return denied;
  await connectToDatabase();
  const rows = await Report.find({ targetType: { $in: ["video", "community_post"] }, status: "open" }).sort({ createdAt: -1 }).limit(2000).lean();
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.targetType}:${r.targetId}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const targets = Array.from(groups.values()).map((g) => ({ targetType: g[0]!.targetType as ContentType, targetId: g[0]!.targetId }));
  const pv = await previews(targets);
  const items: QueueItem[] = Array.from(groups.entries()).map(([key, g]) => {
    const counts = new Map<string, number>();
    for (const r of g) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
    return {
      content: pv.get(key)!,
      reports: g.length,
      reasons: Array.from(counts, ([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      details: g.map((r) => r.details).filter((d): d is string => Boolean(d)).slice(0, 5),
      escalated: g.some((r) => Boolean(r.escalatedAt)),
      firstReportedAt: g[g.length - 1]!.createdAt.toISOString(),
      lastReportedAt: g[0]!.createdAt.toISOString(),
    };
  });
  items.sort((a, b) => Number(b.escalated) - Number(a.escalated) || b.reports - a.reports || a.firstReportedAt.localeCompare(b.firstReportedAt));
  return { ok: true, items: items.slice(0, 200) };
}

function isContentType(t: unknown): t is ContentType {
  return t === "video" || t === "community_post";
}

async function removeContent(targetType: ContentType, targetId: string): Promise<{ ok: true; authorId: Types.ObjectId } | { ok: false }> {
  const r = targetType === "video" ? await removeVideoByBeryl(targetId) : await removePostByBeryl(targetId);
  return r.ok ? r : { ok: false };
}

/** Remove the content (its author is told) or keep it (its open reports are closed). */
export async function moderate(actor: AdminActor, input: { targetType: unknown; targetId: unknown; action: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "moderation.act", "moderate");
  if (denied) return denied;
  if (!isContentType(input.targetType) || !validId(input.targetId)) return adminFail("not_found", "That post doesn't exist.");
  if (input.action !== "remove" && input.action !== "keep") return adminFail("bad_input", "Pick remove or keep.");
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  await connectToDatabase();
  const targetId = input.targetId;
  if (input.action === "remove") {
    const removed = await removeContent(input.targetType, targetId);
    if (!removed.ok) return adminFail("not_found", "That post was already removed or deleted.");
    await createSecurityNotification({ userId: removed.authorId, type: "beryl_notice", detail: "content_removed" });
  } else {
    const res = await Report.updateMany(
      { targetType: input.targetType, targetId: new Types.ObjectId(targetId), status: "open" },
      { $set: { status: "dismissed", resolution: "kept", resolvedAt: new Date() } }
    );
    if (res.modifiedCount === 0) return adminFail("conflict", "There are no open reports on that post.");
  }
  await audit(actor, { action: input.action === "remove" ? "remove_content" : "keep_content", targetType: input.targetType, targetId, reason });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Takedown requests

export interface TakedownView {
  takedownId: string;
  ref: string;
  kind: ITakedown["kind"];
  requester: { name: string; email: string; organisation: string | null };
  contentUrl: string;
  content: ContentPreview | null;
  description: string;
  receivedAt: string;
  status: ITakedown["status"];
  decision: string | null;
  decidedBy: PersonRef | null;
  decidedAt: string | null;
  loggedBy: PersonRef | null;
  createdAt: string;
}

/** A link inside Beryl to the content it points at: /channels/v/<id> or /channels/c/<slug>/post/<id>. */
export function parseContentUrl(url: string): { targetType: ContentType; targetId: string } | null {
  let path = url.trim();
  try {
    path = new URL(path, "https://beryl.invalid").pathname;
  } catch {
    return null;
  }
  const v = /^\/channels\/v\/([0-9a-f]{24})\/?$/i.exec(path);
  if (v) return { targetType: "video", targetId: v[1]!.toLowerCase() };
  const p = /^\/channels\/c\/[^/]+\/post\/([0-9a-f]{24})\/?$/i.exec(path);
  if (p) return { targetType: "community_post", targetId: p[1]!.toLowerCase() };
  return null;
}

async function takedownViews(rows: ITakedown[]): Promise<TakedownView[]> {
  const people = await peopleById(rows.flatMap((r) => [r.decidedBy, r.loggedBy]));
  const pv = await previews(rows.filter((r) => r.targetType && r.targetId).map((r) => ({ targetType: r.targetType!, targetId: r.targetId! })));
  return rows.map((r) => ({
    takedownId: r._id.toString(),
    ref: r.ref,
    kind: r.kind,
    requester: { name: r.requester.name, email: r.requester.email, organisation: r.requester.organisation ?? null },
    contentUrl: r.contentUrl,
    content: r.targetType && r.targetId ? (pv.get(`${r.targetType}:${r.targetId}`) ?? null) : null,
    description: r.description,
    receivedAt: r.receivedAt.toISOString(),
    status: r.status,
    decision: r.decision ?? null,
    decidedBy: r.decidedBy ? (people.get(r.decidedBy.toString()) ?? null) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    loggedBy: people.get(r.loggedBy.toString()) ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listTakedowns(actor: AdminActor): Promise<{ ok: true; items: TakedownView[] } | AdminFailure> {
  const denied = await need(actor, "takedowns.manage", "view_takedowns");
  if (denied) return denied;
  await connectToDatabase();
  const rows = await Takedown.find({}).sort({ status: 1, receivedAt: -1 }).limit(200).lean<ITakedown[]>();
  return { ok: true, items: await takedownViews(rows) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function logTakedown(
  actor: AdminActor,
  input: { kind: unknown; name: unknown; email: unknown; organisation?: unknown; contentUrl: unknown; description: unknown; receivedAt: unknown }
): Promise<{ ok: true; takedown: TakedownView } | AdminFailure> {
  const denied = await need(actor, "takedowns.manage", "log_takedown");
  if (denied) return denied;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const kind = input.kind;
  if (kind !== "copyright" && kind !== "legal" && kind !== "other") return adminFail("bad_input", "Pick the kind of request.");
  const name = str(input.name, 120);
  const email = str(input.email, 200).toLowerCase();
  const contentUrl = str(input.contentUrl, 500);
  const description = str(input.description, 4000);
  if (name.length < 2) return adminFail("bad_input", "Write who sent the request.");
  if (!EMAIL.test(email)) return adminFail("bad_input", "Write the requester's email address.");
  if (description.length < 10) return adminFail("bad_input", "Write what the request says (at least 10 characters).");
  const target = parseContentUrl(contentUrl);
  if (!target) return adminFail("bad_input", "Paste the link to the post in Beryl (a Channels post or a Community post).");
  const received = typeof input.receivedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.receivedAt) ? new Date(`${input.receivedAt}T12:00:00+01:00`) : new Date();
  if (Number.isNaN(received.getTime()) || received.getTime() > Date.now() + 86400_000) return adminFail("bad_input", "That date isn't valid.");
  await connectToDatabase();
  const row = await Takedown.create({
    ref: `T-${randomInt(100000, 999999)}${Date.now().toString(36).slice(-2).toUpperCase()}`,
    kind,
    requester: { name, email, organisation: str(input.organisation, 120) || null },
    contentUrl,
    targetType: target.targetType,
    targetId: new Types.ObjectId(target.targetId),
    description,
    receivedAt: received,
    status: "open",
    loggedBy: oid(actor.userId),
  });
  await audit(actor, { action: "log_takedown", targetType: target.targetType, targetId: target.targetId, detail: `${row.ref} (${kind})` });
  const [view] = await takedownViews([row.toObject() as ITakedown]);
  return { ok: true, takedown: view! };
}

/** Act on a takedown: remove the content, or reject the request. Either way the decision is recorded. */
export async function decideTakedown(actor: AdminActor, takedownId: string, input: { action: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "takedowns.manage", "decide_takedown", { type: "takedown", id: takedownId });
  if (denied) return denied;
  if (input.action !== "remove" && input.action !== "reject") return adminFail("bad_input", "Pick remove or reject.");
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(takedownId)) return adminFail("not_found", "That request doesn't exist.");
  await connectToDatabase();
  const row = await Takedown.findOne({ _id: takedownId, status: "open" });
  if (!row) return adminFail("conflict", "That request was already decided.");
  if (input.action === "remove" && row.targetType && row.targetId) {
    const removed = await removeContent(row.targetType, row.targetId.toString());
    if (removed.ok) await createSecurityNotification({ userId: removed.authorId, type: "beryl_notice", detail: "content_removed" });
  }
  const res = await Takedown.updateOne(
    { _id: row._id, status: "open" },
    { $set: { status: input.action === "remove" ? "actioned" : "rejected", decision: reason, decidedBy: oid(actor.userId), decidedAt: new Date() } }
  );
  if (res.modifiedCount === 0) return adminFail("conflict", "That request was already decided.");
  await audit(actor, { action: input.action === "remove" ? "takedown_removed" : "takedown_rejected", targetType: "takedown", targetId: row._id, reason, detail: row.ref });
  return { ok: true };
}
