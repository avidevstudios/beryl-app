import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { realmHiddenIds, realmSeparated, realmSeparatedFrom, realmSeparatedPair } from "@/server/demo/realm";
import { canDiscoverByPhone, canFollow, canMessage, canViewProfile, getRelationshipState } from "@/server/services/relationship.service";
import { Follow, Friendship } from "@/models/Relationship";
import { User } from "@/models/User";
import { Community, CommunityMember, CommunityPost } from "@/models/Community";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo } from "@/models/ChannelVideo";
import { Notification } from "@/models/Misc";
import { listCommunities, suggestedCommunities, getCommunityBySlug } from "@/server/services/community.service";
import { getVideoFeed } from "@/server/services/channel-video.service";
import { createNotifications, listNotifications } from "@/server/services/notification.service";
import { lookupRecipientByUsername } from "@/server/beryva/send/recipients";
import { openBeryva } from "@/server/beryva/account.service";
import { castUser, realUser, visitorUser } from "@/tests/demo/helpers";

// Phase DEMO: demo accounts and real accounts never see each other; two demo
// visitors don't either; a visitor and the demo cast do.

const id = () => new Types.ObjectId();

describe("the realm rule", () => {
  it("separates real from demo and visitor from visitor, never anyone from themselves", () => {
    const a = id();
    const b = id();
    expect(realmSeparated({ id: a, role: null }, { id: b, role: null })).toBe(false);
    expect(realmSeparated({ id: a, role: null }, { id: b, role: "visitor" })).toBe(true);
    expect(realmSeparated({ id: a, role: null }, { id: b, role: "cast" })).toBe(true);
    expect(realmSeparated({ id: a, role: "visitor" }, { id: b, role: "visitor" })).toBe(true);
    expect(realmSeparated({ id: a, role: "visitor" }, { id: b, role: "cast" })).toBe(false);
    expect(realmSeparated({ id: a, role: "cast" }, { id: b, role: "cast" })).toBe(false);
    expect(realmSeparated({ id: a, role: "visitor" }, { id: a, role: "visitor" })).toBe(false);
  });

  it("hidden lists: a real viewer hides every demo account; a visitor hides everyone but the cast", async () => {
    const [real, other, v1, v2, cast] = await Promise.all([realUser(), realUser(), visitorUser(), visitorUser(), castUser("kemi")]);
    const sorted = (ids: unknown[]) => ids.map(String).sort();
    expect(sorted(await realmHiddenIds(real._id))).toEqual(sorted([v1._id, v2._id, cast._id]));
    expect(sorted(await realmHiddenIds(v1._id))).toEqual(sorted([real._id, other._id, v2._id]));
    expect(sorted(await realmHiddenIds(cast._id))).toEqual(sorted([real._id, other._id]));
    expect(sorted([...(await realmSeparatedFrom(v1._id, [real._id, v2._id, cast._id]))])).toEqual(sorted([real._id, v2._id]));
  });
});

describe("relationships: like a block nobody can lift", () => {
  it("a real account and a demo account can't message, follow or see each other's profile", async () => {
    const [real, visitor] = await Promise.all([realUser(), visitorUser()]);
    await User.updateMany({}, { $set: { "privacy.whoCanMessage": "everyone" } });
    for (const [a, b] of [
      [real._id, visitor._id],
      [visitor._id, real._id],
    ]) {
      expect((await canMessage(a!, b!)).allowed).toBe(false);
      expect((await canViewProfile(a!, b!)).allowed).toBe(false);
      expect((await canFollow(a!, b!)).allowed).toBe(false);
      // Never shown as a block the viewer could lift.
      expect(await getRelationshipState(a!, b!)).toMatchObject({ isBlockedByViewer: false, isBlockedByTarget: true });
    }
  });

  it("a visitor and the cast are friends as usual; two visitors aren't", async () => {
    const [visitor, other, cast] = await Promise.all([visitorUser(), visitorUser(), castUser()]);
    await User.updateMany({}, { $set: { "privacy.whoCanMessage": "everyone" } });
    await Follow.create([
      { followerId: visitor._id, followingId: cast._id },
      { followerId: cast._id, followingId: visitor._id },
    ]);
    const [a, b] = visitor._id.toString() < cast._id.toString() ? [visitor._id, cast._id] : [cast._id, visitor._id];
    await Friendship.create({ userAId: a, userBId: b });
    expect((await canMessage(visitor._id, cast._id)).allowed).toBe(true);
    expect((await canViewProfile(visitor._id, cast._id)).allowed).toBe(true);
    expect((await canMessage(visitor._id, other._id)).allowed).toBe(false);
    expect(await realmSeparatedPair(visitor._id, other._id)).toBe(true);
  });

  it("phone search never finds the other side", async () => {
    const [real, visitor] = await Promise.all([realUser(), visitorUser()]);
    expect((await canDiscoverByPhone(visitor._id, real._id)).allowed).toBe(false);
    expect((await canDiscoverByPhone(real._id, visitor._id)).allowed).toBe(false);
  });
});

describe("lists and feeds", () => {
  it("communities: a real account never finds a demo one; a visitor never finds a real one or another visitor's", async () => {
    const [real, visitor, other] = await Promise.all([realUser(), visitorUser(), visitorUser()]);
    const make = (ownerId: Types.ObjectId, name: string) => Community.create({ name, nameLower: name.toLowerCase(), slug: name.toLowerCase(), topic: "design", ownerId, memberCount: 1 });
    await Promise.all([make(real._id, "Realcircle"), make(visitor._id, "Democircle"), make(other._id, "Othercircle")]);
    expect((await listCommunities(real._id)).items.map((c) => c.name)).toEqual(["Realcircle"]);
    expect((await listCommunities(visitor._id)).items.map((c) => c.name)).toEqual(["Democircle"]);
    expect((await suggestedCommunities(real._id)).map((c) => c.name)).toEqual(["Realcircle"]);
    expect(await getCommunityBySlug("democircle", real._id)).toBeNull();
    expect(await getCommunityBySlug("realcircle", visitor._id)).toBeNull();
    expect(await getCommunityBySlug("othercircle", visitor._id)).toBeNull();
    expect(await getCommunityBySlug("democircle", visitor._id)).not.toBeNull();
  });

  it("a demo community's posts can't be reached by a real account even by its address", async () => {
    const [real, cast] = await Promise.all([realUser(), castUser()]);
    const c = await Community.create({ name: "Cast", nameLower: "cast", slug: "cast-c", topic: "design", ownerId: cast._id, joinType: "open" });
    await CommunityMember.create({ communityId: c._id, userId: cast._id, role: "owner", status: "active" });
    await CommunityPost.create({ communityId: c._id, authorId: cast._id, kind: "post", text: "hello" });
    expect(await getCommunityBySlug("cast-c", real._id)).toBeNull();
  });

  it("the channels feed leaves out the other side", async () => {
    const [real, cast] = await Promise.all([realUser(), castUser()]);
    await ChannelProfile.create([
      { userId: real._id, username: `chr${Date.now() % 100000}`, displayName: "Real" },
      { userId: cast._id, username: `chc${Date.now() % 100000}`, displayName: "Cast" },
    ]);
    const video = (authorId: Types.ObjectId) => ({ authorId, kind: "video", media: { url: "https://res.cloudinary.com/x/video/upload/v.mp4", publicId: `v${authorId.toString()}`, durationSeconds: 5 }, caption: "c" });
    await ChannelVideo.create([video(real._id), video(cast._id)]);
    expect((await getVideoFeed(real._id, "explore")).items.map((v) => v.channel.userId)).toEqual([real._id.toString()]);
    expect((await getVideoFeed(cast._id, "explore")).items.map((v) => v.channel.userId)).toEqual([cast._id.toString()]);
  });

  it("notifications: none are made across, and older ones aren't listed", async () => {
    const [real, visitor] = await Promise.all([realUser(), visitorUser()]);
    await createNotifications([real._id], { actorId: visitor._id, type: "follow" });
    expect(await Notification.countDocuments({ userId: real._id })).toBe(0);
    await Notification.create({ userId: real._id, actorId: visitor._id, type: "follow", read: false, dedupeKey: "old-row" });
    expect((await listNotifications(real._id)).items).toHaveLength(0);
  });

  it("sending by @username never finds someone on the other side", async () => {
    const [real, visitor] = await Promise.all([realUser(), visitorUser()]);
    await Promise.all([openBeryva(real._id), openBeryva(visitor._id)]);
    const actor = { userId: visitor._id.toString(), sessionId: new Types.ObjectId().toString(), context: {} };
    expect(await lookupRecipientByUsername(actor, real.username, "SOL")).toMatchObject({ ok: false, reason: "not_found" });
    const back = { userId: real._id.toString(), sessionId: new Types.ObjectId().toString(), context: {} };
    expect(await lookupRecipientByUsername(back, visitor.username, "SOL")).toMatchObject({ ok: false, reason: "not_found" });
  });
});
