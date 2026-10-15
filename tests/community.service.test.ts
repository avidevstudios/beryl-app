import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { Notification, Report } from "@/models/Misc";
import { Community, CommunityBookmark, CommunityMember, CommunityPost, CommunityPostLike } from "@/models/Community";
import {
  createCommunity,
  updateCommunity,
  deleteCommunity,
  getCommunityBySlug,
  listCommunities,
  suggestedCommunities,
  myCommunities,
  joinCommunity,
  leaveCommunity,
  setCommunityMuted,
  listJoinRequests,
  answerJoinRequest,
  listMembers,
  setModerator,
  removeMember,
  banMember,
  unbanMember,
  listBanned,
  COMMUNITY_CREATE_RATE_LIMIT,
  COMMUNITY_JOIN_RATE_LIMIT,
} from "@/server/services/community.service";
import { communityFeed, createPost, homeFeed, getPostThread } from "@/server/services/community-post.service";
import { createSignedUpload } from "@/server/services/media.service";
import { listNotifications } from "@/server/services/notification.service";
import { getCurrentUserId } from "@/server/lib/session";
import * as communitiesRoute from "@/app/api/communities/route";
import * as communityRoute from "@/app/api/communities/[communityId]/route";
import * as joinRoute from "@/app/api/communities/[communityId]/join/route";
import * as requestRoute from "@/app/api/communities/[communityId]/requests/[userId]/route";
import * as banRoute from "@/app/api/communities/[communityId]/members/[userId]/ban/route";
import * as moderatorRoute from "@/app/api/communities/[communityId]/members/[userId]/moderator/route";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { seedRateLimit, startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

const CLOUD = "beryl-test-cloud";

beforeAll(async () => {
  await Promise.all([CommunityMember.createIndexes(), Community.createIndexes(), Notification.createIndexes(), CommunityPost.createIndexes()]);
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  vi.mocked(fetchResource).mockReset();
  vi.mocked(fetchResource).mockImplementation(
    async (publicId: string): Promise<CloudinaryResource> => ({
      public_id: publicId,
      resource_type: "image",
      type: "upload",
      bytes: 200_000,
      format: "jpg",
      width: 1500,
      height: 500,
      secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg`,
    })
  );
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

let n = 0;
async function makeUser(name = "Person") {
  const id = new Types.ObjectId();
  n++;
  await User.create({ _id: id, email: `${id}@test.dev`, username: `user${n}_${id.toString().slice(-4)}`, name });
  return id;
}
const usernameOf = async (id: Types.ObjectId) => (await User.findById(id).lean())!.username;

async function makeCommunity(owner: Types.ObjectId, overrides: Partial<Parameters<typeof createCommunity>[1]> = {}) {
  n++;
  const r = await createCommunity(owner, { name: `Lagos Runners ${n}`, topic: "sports", rules: [{ title: "Be kind" }], joinType: "open", ...overrides });
  if (!r.ok) throw new Error(`create failed: ${r.reason}`);
  return r.community;
}

async function join(id: string, user: Types.ObjectId) {
  const r = await joinCommunity(id, user, true);
  if (!r.ok) throw new Error(`join failed: ${r.reason}`);
  return r.status;
}

const typesFor = async (user: Types.ObjectId) => (await listNotifications(user)).items.map((i) => i.type);

describe("creating and editing", () => {
  it("creates a community with its owner as first member, a unique slug, and rejects a duplicate name", async () => {
    const owner = await makeUser();
    const created = await createCommunity(owner, {
      name: "  Lagos   Runners ",
      description: "Saturday long runs",
      topic: "sports",
      rules: [{ title: " Be kind ", details: "No insults" }, { title: "  " }],
      joinType: "open",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.community).toMatchObject({
      name: "Lagos Runners",
      slug: "lagos-runners",
      memberCount: 1,
      rules: [{ title: "Be kind", details: "No insults" }],
      viewer: { role: "owner", status: "active", canModerate: true, isOwner: true, canPost: true },
    });
    expect(await createCommunity(owner, { name: "lagos runners", topic: "sports", rules: [], joinType: "open" })).toEqual({ ok: false, reason: "name_taken" });

    // A name that slugs the same gets a suffix.
    const other = await createCommunity(owner, { name: "Lagos: Runners!", topic: "sports", rules: [], joinType: "open" });
    expect(other.ok && other.community.slug).toMatch(/^lagos-runners-[a-z2-9]{5}$/);
  });

  it("creating is rate limited", async () => {
    startAtFreshRateLimitWindow(COMMUNITY_CREATE_RATE_LIMIT.windowSeconds);
    const owner = await makeUser();
    await seedRateLimit(`community-create:${owner}`, COMMUNITY_CREATE_RATE_LIMIT.windowSeconds, COMMUNITY_CREATE_RATE_LIMIT.limit);
    expect(await createCommunity(owner, { name: "One more", topic: "food", rules: [], joinType: "open" })).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("only the owner edits it, banner and avatar are verified uploads, and old files are deleted", async () => {
    const owner = await makeUser();
    const mod = await makeUser();
    const c = await makeCommunity(owner);
    await join(c.communityId, mod);
    await setModerator(c.communityId, owner, mod.toString(), true);
    expect(await updateCommunity(c.communityId, mod, { description: "nope" })).toEqual({ ok: false, reason: "forbidden" });

    const banner = { publicId: `beryl/communities/${c.communityId}/images/${owner}/abc-1`, resourceType: "image" as const, kind: "image" as const };
    const updated = await updateCommunity(c.communityId, owner, { description: "New", joinType: "request", banner });
    expect(updated.ok && updated.community).toMatchObject({ description: "New", joinType: "request", bannerUrl: expect.stringContaining("abc-1") });
    expect(await updateCommunity(c.communityId, owner, { avatar: { ...banner, publicId: `beryl/communities/${c.communityId}/images/${mod}/x-2` } })).toMatchObject({
      ok: false,
      attachmentReason: "invalid_context",
    });
    const removed = await updateCommunity(c.communityId, owner, { banner: null });
    expect(removed.ok && removed.community.bannerUrl).toBeNull();
    expect(vi.mocked(destroyResource)).toHaveBeenCalledWith(banner.publicId, "image");
    // The slug (its link) never changes.
    const renamed = await updateCommunity(c.communityId, owner, { name: "Renamed" });
    expect(renamed.ok && renamed.community).toMatchObject({ name: "Renamed", slug: c.slug });
  });

  it("uploads: the owner signs community images; members sign post media; others can't", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const stranger = await makeUser();
    const c = await makeCommunity(owner);
    await join(c.communityId, member);
    const sign = (user: Types.ObjectId, purpose: "community_image" | "community_post_media", mimeType = "image/jpeg") =>
      createSignedUpload(user, { purpose, targetId: c.communityId, mimeType, sizeBytes: 1000 });
    expect((await sign(owner, "community_image")).ok).toBe(true);
    expect(await sign(member, "community_image")).toMatchObject({ ok: false, category: "forbidden" });
    expect((await sign(member, "community_post_media", "video/mp4")).ok).toBe(true);
    expect(await sign(stranger, "community_post_media")).toMatchObject({ ok: false, category: "forbidden" });
  });

  it("deleting takes members, posts, likes, bookmarks, reports and notifications with it (owner only)", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const c = await makeCommunity(owner);
    await join(c.communityId, member);
    const p = await createPost(c.communityId, member, { text: "hello" });
    if (!p.ok) throw new Error();
    const { setPostLike, setBookmark, reportPost } = await import("@/server/services/community-post.service");
    await setPostLike(p.post.postId, owner, true);
    await setBookmark(p.post.postId, owner, true);
    await reportPost(p.post.postId, owner, { reason: "spam" });
    expect(await deleteCommunity(c.communityId, member)).toEqual({ ok: false, reason: "forbidden" });
    expect(await deleteCommunity(c.communityId, owner)).toEqual({ ok: true });
    for (const model of [Community, CommunityMember, CommunityPost, CommunityPostLike, CommunityBookmark, Report] as const) {
      expect(await (model as typeof Community).countDocuments({})).toBe(0);
    }
    expect(await Notification.countDocuments({ communityId: new Types.ObjectId(c.communityId) })).toBe(0);
  });
});

describe("joining", () => {
  it("open: accept the rules and you're in; leave any time; the owner can't leave", async () => {
    const owner = await makeUser();
    const me = await makeUser();
    const c = await makeCommunity(owner);
    expect(await joinCommunity(c.communityId, me, false)).toEqual({ ok: false, reason: "rules_not_accepted" });
    expect(await joinCommunity(c.communityId, me, true)).toEqual({ ok: true, status: "active" });
    expect(await joinCommunity(c.communityId, me, true)).toEqual({ ok: true, status: "active" });
    expect((await getCommunityBySlug(c.slug, me))!).toMatchObject({ memberCount: 2, viewer: { role: "member", status: "active" } });
    expect(await leaveCommunity(c.communityId, me)).toEqual({ ok: true });
    expect((await getCommunityBySlug(c.slug, me))!).toMatchObject({ memberCount: 1, viewer: { role: null, status: null } });
    expect(await leaveCommunity(c.communityId, owner)).toEqual({ ok: false, reason: "owner_cannot_leave" });
  });

  it("request to join: moderators are told, approve or decline, the requester is told on approval, and can withdraw", async () => {
    const owner = await makeUser();
    const mod = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeCommunity(owner, { joinType: "request" });
    await CommunityMember.create({ communityId: new Types.ObjectId(c.communityId), userId: mod, role: "moderator", status: "active" });

    expect(await join(c.communityId, a)).toBe("pending");
    expect(await join(c.communityId, b)).toBe("pending");
    expect(await typesFor(owner)).toEqual(["community_join_request", "community_join_request"]);
    expect(await typesFor(mod)).toHaveLength(2);
    // Pending people can't read a request-to-join community.
    expect(await communityFeed(c.communityId, a, "latest")).toEqual({ ok: false, reason: "not_found" });

    const requests = await listJoinRequests(c.communityId, mod);
    expect(requests.ok && requests.items.map((r) => r.userId)).toEqual([a.toString(), b.toString()]);
    expect(await listJoinRequests(c.communityId, a)).toEqual({ ok: false, reason: "forbidden" });
    expect(await answerJoinRequest(c.communityId, a, b.toString(), true)).toMatchObject({ ok: false, reason: "forbidden" });

    expect(await answerJoinRequest(c.communityId, mod, a.toString(), true)).toEqual({ ok: true });
    expect(await answerJoinRequest(c.communityId, mod, a.toString(), true)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await typesFor(a)).toEqual(["community_join_approved"]);
    expect((await communityFeed(c.communityId, a, "latest")).ok).toBe(true);
    // Owner + the approved requester (the moderator row above was inserted directly, outside the counter).
    expect((await getCommunityBySlug(c.slug, a))!.memberCount).toBe(2);

    expect(await leaveCommunity(c.communityId, b)).toEqual({ ok: true }); // withdraw
    expect(await answerJoinRequest(c.communityId, mod, b.toString(), false)).toMatchObject({ ok: false, reason: "not_found" });
    // Answered and withdrawn requests take their notifications with them.
    expect(await typesFor(owner)).toEqual([]);
  });

  it("joining is rate limited", async () => {
    startAtFreshRateLimitWindow(COMMUNITY_JOIN_RATE_LIMIT.windowSeconds);
    const owner = await makeUser();
    const me = await makeUser();
    const c = await makeCommunity(owner);
    await seedRateLimit(`community-join:${me}`, COMMUNITY_JOIN_RATE_LIMIT.windowSeconds, COMMUNITY_JOIN_RATE_LIMIT.limit);
    expect(await joinCommunity(c.communityId, me, true)).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("muting takes a community out of my home feed only", async () => {
    const owner = await makeUser();
    const me = await makeUser();
    const c = await makeCommunity(owner);
    await join(c.communityId, me);
    await createPost(c.communityId, owner, { text: "news" });
    expect((await homeFeed(me, "latest")).items).toHaveLength(1);
    expect(await setCommunityMuted(c.communityId, me, true)).toEqual({ ok: true });
    expect((await homeFeed(me, "latest")).items).toHaveLength(0);
    expect((await getCommunityBySlug(c.slug, me))!.viewer.muted).toBe(true);
    const feed = await communityFeed(c.communityId, me, "latest");
    expect(feed.ok && feed.page.items).toHaveLength(1);
    await setCommunityMuted(c.communityId, me, false);
    expect((await homeFeed(me, "latest")).items).toHaveLength(1);
    expect(await setCommunityMuted(c.communityId, await makeUser(), true)).toEqual({ ok: false, reason: "not_member" });
  });
});

describe("discovery", () => {
  it("search by name, browse by topic, suggestions and my communities; banned ones never show", async () => {
    const owner = await makeUser();
    const me = await makeUser();
    const runners = await makeCommunity(owner, { name: "Lagos Runners", topic: "sports" });
    const cyclists = await makeCommunity(owner, { name: "Abuja Cyclists", topic: "sports" });
    const cooks = await makeCommunity(owner, { name: "Sunday Cooks", topic: "food" });
    const banned = await makeCommunity(owner, { name: "Runners Club", topic: "sports" });
    await join(cyclists.communityId, await makeUser()); // bigger
    await banMember(banned.communityId, owner, me.toString());

    expect((await listCommunities(me, { q: "runner" })).items.map((c) => c.name)).toEqual(["Lagos Runners"]);
    expect((await listCommunities(me, { topic: "sports" })).items.map((c) => c.name)).toEqual(["Abuja Cyclists", "Lagos Runners"]);
    const page1 = await listCommunities(me, { limit: 1 });
    expect(page1.nextCursor).not.toBeNull();
    expect((await listCommunities(me, { limit: 5, cursor: page1.nextCursor })).items.map((c) => c.name)).not.toContain(page1.items[0]!.name);
    expect(await getCommunityBySlug(banned.slug, me)).toBeNull();

    await join(runners.communityId, me);
    expect((await myCommunities(me)).map((c) => c.name)).toEqual(["Lagos Runners"]);
    // Same topic as mine first, never ones I'm in or banned from.
    const suggested = (await suggestedCommunities(me)).map((c) => c.name);
    expect(suggested[0]).toBe("Abuja Cyclists");
    expect(suggested).toContain("Sunday Cooks");
    expect(suggested).not.toContain("Lagos Runners");
    expect(suggested).not.toContain("Runners Club");
    void cooks;
  });
});

describe("members and moderation of members", () => {
  async function setup() {
    const owner = await makeUser("Owner");
    const mod = await makeUser("Mod");
    const member = await makeUser("Member");
    const other = await makeUser("Other");
    const c = await makeCommunity(owner);
    for (const u of [mod, member, other]) await join(c.communityId, u);
    expect(await setModerator(c.communityId, owner, mod.toString(), true)).toEqual({ ok: true });
    return { owner, mod, member, other, c };
  }

  it("only the owner adds or removes moderators", async () => {
    const { owner, mod, member, c } = await setup();
    expect(await setModerator(c.communityId, mod, member.toString(), true)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await setModerator(c.communityId, member, member.toString(), true)).toMatchObject({ ok: false, reason: "forbidden" });
    const mods = await listMembers(c.communityId, member, { moderatorsOnly: true });
    expect(mods.ok && mods.page.items.map((m) => [m.name, m.role])).toEqual([
      ["Owner", "owner"],
      ["Mod", "moderator"],
    ]);
    expect(await setModerator(c.communityId, owner, mod.toString(), false)).toEqual({ ok: true });
    expect((await CommunityMember.findOne({ userId: mod }).lean())!.role).toBe("member");
  });

  it("moderators remove and ban members; only the owner acts on a moderator; nobody acts on the owner or themselves", async () => {
    const { owner, mod, member, other, c } = await setup();
    expect(await removeMember(c.communityId, member, other.toString())).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await removeMember(c.communityId, mod, owner.toString())).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await banMember(c.communityId, mod, mod.toString())).toMatchObject({ ok: false, reason: "forbidden" });
    const mod2 = await makeUser();
    await join(c.communityId, mod2);
    await setModerator(c.communityId, owner, mod2.toString(), true);
    expect(await banMember(c.communityId, mod, mod2.toString())).toMatchObject({ ok: false, reason: "forbidden" });

    expect(await removeMember(c.communityId, mod, other.toString())).toEqual({ ok: true });
    expect((await getCommunityBySlug(c.slug, owner))!.memberCount).toBe(4);
    expect(await join(c.communityId, other)).toBe("active"); // removed people may come back

    expect(await banMember(c.communityId, mod, member.toString())).toEqual({ ok: true });
    expect(await joinCommunity(c.communityId, member, true)).toEqual({ ok: false, reason: "not_found" });
    expect(await getCommunityBySlug(c.slug, member)).toBeNull();
    const banned = await listBanned(c.communityId, mod);
    expect(banned.ok && banned.items.map((b) => b.userId)).toEqual([member.toString()]);
    expect(await listBanned(c.communityId, other)).toEqual({ ok: false, reason: "forbidden" });

    // Banning someone who isn't a member works too (they can't join later).
    const outsider = await makeUser();
    expect(await banMember(c.communityId, mod, outsider.toString())).toEqual({ ok: true });
    expect(await joinCommunity(c.communityId, outsider, true)).toEqual({ ok: false, reason: "not_found" });

    expect(await unbanMember(c.communityId, mod, member.toString())).toEqual({ ok: true });
    expect(await join(c.communityId, member)).toBe("active");
    expect(await banMember(c.communityId, owner, mod2.toString())).toEqual({ ok: true });
  });

  it("a banned member's posts disappear from the community; blocked people are left out of the member list", async () => {
    const { mod, member, other, c } = await setup();
    await createPost(c.communityId, member, { text: "from member" });
    await createPost(c.communityId, other, { text: "from other" });
    await banMember(c.communityId, mod, member.toString());
    const feed = await communityFeed(c.communityId, mod, "latest");
    expect(feed.ok && feed.page.items.map((p) => p.text)).toEqual(["from other"]);

    await Block.create({ blockerId: other, blockedId: mod });
    const members = await listMembers(c.communityId, other);
    expect(members.ok && members.page.items.map((m) => m.name)).not.toContain("Mod");
  });

  it("request-to-join communities: non-members see the header but not posts or members", async () => {
    const owner = await makeUser();
    const outsider = await makeUser();
    const c = await makeCommunity(owner, { joinType: "request" });
    await createPost(c.communityId, owner, { text: "inside" });
    const seen = await getCommunityBySlug(c.slug, outsider);
    expect(seen).toMatchObject({ name: c.name, viewer: { canRead: false, canPost: false } });
    expect(await communityFeed(c.communityId, outsider, "latest")).toEqual({ ok: false, reason: "not_found" });
    expect(await listMembers(c.communityId, outsider)).toEqual({ ok: false, reason: "not_found" });
    const post = (await CommunityPost.findOne({}).lean())!;
    expect(await getPostThread(post._id.toString(), outsider)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("routes", () => {
  const json = (url: string, method: string, body?: unknown) => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

  it("need sign-in, validate input, and check moderator permissions on the server", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await communitiesRoute.GET(json("http://localhost/api/communities", "GET"))).status).toBe(401);

    vi.mocked(getCurrentUserId).mockResolvedValue(owner.toString());
    expect((await communitiesRoute.POST(json("http://localhost/api/communities", "POST", { name: "ab", topic: "sports" }))).status).toBe(400);
    expect((await communitiesRoute.POST(json("http://localhost/api/communities", "POST", { name: "Fine name", topic: "made-up" }))).status).toBe(400);
    const created = await communitiesRoute.POST(json("http://localhost/api/communities", "POST", { name: "Route Club", topic: "music", joinType: "request" }));
    expect(created.status).toBe(200);
    const { community } = await created.json();
    const params = { params: Promise.resolve({ communityId: community.communityId }) };
    const bySlug = await communitiesRoute.GET(json(`http://localhost/api/communities?slug=${community.slug}`, "GET"));
    expect((await bySlug.json()).community.communityId).toBe(community.communityId);
    expect((await communityRoute.PATCH(json("http://localhost/x", "PATCH", {}), params)).status).toBe(400);
    expect((await communityRoute.GET(json("http://localhost/x", "GET"), { params: Promise.resolve({ communityId: "nope" }) })).status).toBe(400);

    vi.mocked(getCurrentUserId).mockResolvedValue(member.toString());
    expect((await joinRoute.POST(json("http://localhost/x", "POST", {}), params)).status).toBe(400);
    expect((await joinRoute.POST(json("http://localhost/x", "POST", { acceptRules: false }), params)).status).toBe(400);
    const joined = await joinRoute.POST(json("http://localhost/x", "POST", { acceptRules: true }), params);
    expect(await joined.json()).toEqual({ status: "pending" });
    const userParams = { params: Promise.resolve({ communityId: community.communityId, userId: member.toString() }) };
    // A member can't approve themselves, ban, or make moderators.
    expect((await requestRoute.POST(json("http://localhost/x", "POST", { approve: true }), userParams)).status).toBe(403);
    expect((await banRoute.POST(json("http://localhost/x", "POST"), { params: Promise.resolve({ communityId: community.communityId, userId: owner.toString() }) })).status).toBe(403);
    expect((await moderatorRoute.PUT(json("http://localhost/x", "PUT", { moderator: true }), userParams)).status).toBe(403);
    expect((await communityRoute.DELETE(json("http://localhost/x", "DELETE"), params)).status).toBe(403);

    vi.mocked(getCurrentUserId).mockResolvedValue(owner.toString());
    expect((await requestRoute.POST(json("http://localhost/x", "POST", { approve: true }), userParams)).status).toBe(200);
    expect((await moderatorRoute.PUT(json("http://localhost/x", "PUT", { moderator: true }), userParams)).status).toBe(200);
    expect((await communityRoute.DELETE(json("http://localhost/x", "DELETE"), params)).status).toBe(200);
    void usernameOf;
  });
});
