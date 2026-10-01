import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Group, GroupMember, MAX_GROUP_MEMBERS } from "@/models/Group";
import { Message } from "@/models/Message";
import { Block } from "@/models/Relationship";
import {
  createGroup,
  getGroupIfMember,
  getGroupInfo,
  updateGroupInfo,
  addGroupMembers,
  removeGroupMember,
  leaveGroup,
  promoteToAdmin,
  demoteAdmin,
  deleteGroup,
  getGroupMembersList,
  getUserGroupList,
} from "@/server/services/group.service";

async function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
    phoneNumber: `+1555${id.toString().slice(-7)}`,
    ...overrides,
  });
  return id;
}

describe("createGroup", () => {
  it("makes the creator an admin with the right initial member count", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const memberB = await makeUser();

    const result = await createGroup(creator, { name: "Trip Planning", memberIds: [memberA, memberB] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const group = await Group.findById(result.groupId);
    expect(group?.memberCount).toBe(3);

    const creatorMember = await GroupMember.findOne({ groupId: result.groupId, userId: creator });
    expect(creatorMember?.role).toBe("admin");
  });

  it("rejects creation outright when the member list exceeds the cap", async () => {
    const creator = await makeUser();
    const tooMany = Array.from({ length: MAX_GROUP_MEMBERS }, () => new Types.ObjectId());
    const result = await createGroup(creator, { name: "Huge Group", memberIds: tooMany });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("member_cap_reached");
  });

  it("excludes a blocked candidate from initial membership rather than failing the whole creation", async () => {
    const creator = await makeUser();
    const blockedCandidate = await makeUser();
    const normalCandidate = await makeUser();
    await Block.create({ blockerId: creator, blockedId: blockedCandidate });

    const result = await createGroup(creator, {
      name: "Group",
      memberIds: [blockedCandidate, normalCandidate],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.addedMemberIds).toEqual([normalCandidate.toString()]);
    expect(result.rejectedMemberIds).toEqual([{ userId: blockedCandidate.toString(), reason: "blocked" }]);

    const memberRow = await GroupMember.findOne({ groupId: result.groupId, userId: blockedCandidate });
    expect(memberRow).toBeNull();
  });

  it("de-duplicates the member list and never adds the creator twice", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const result = await createGroup(creator, { name: "Group", memberIds: [memberA, memberA, creator] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rows = await GroupMember.find({ groupId: result.groupId });
    expect(rows).toHaveLength(2); // creator + memberA, no duplicates
  });
});

describe("getGroupIfMember", () => {
  it("returns null for a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getGroupIfMember(created.groupId, outsider);
    expect(result).toBeNull();
  });

  it("returns the group for an actual member", async () => {
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getGroupIfMember(created.groupId, creator);
    expect(result?.name).toBe("Group");
  });
});

describe("getGroupInfo / updateGroupInfo", () => {
  it("computes canSendMessages correctly under an admins-only policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await updateGroupInfo(created.groupId, creator, { permissions: { whoCanSendMessages: "admins" } });

    const creatorInfo = await getGroupInfo(created.groupId, creator);
    const memberInfo = await getGroupInfo(created.groupId, member);
    expect(creatorInfo.ok && creatorInfo.info.canSendMessages).toBe(true);
    expect(memberInfo.ok && memberInfo.info.canSendMessages).toBe(false);
  });

  it("denies updateGroupInfo for a plain member under the default admins-only info policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await updateGroupInfo(created.groupId, member, { name: "Renamed" });
    expect(result.allowed).toBe(false);
  });

  it("applies a partial update without touching unspecified fields", async () => {
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "Original Name", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await Group.updateOne({ _id: created.groupId }, { $set: { description: "Original description" } });

    await updateGroupInfo(created.groupId, creator, { name: "New Name" });

    const group = await Group.findById(created.groupId);
    expect(group?.name).toBe("New Name");
    expect(group?.description).toBe("Original description");
  });
});

describe("addGroupMembers", () => {
  it("denies a plain member under the default admins-only add-members policy... wait, default is 'all'", async () => {
    // Default whoCanAddMembers policy is "all" per models/Group.ts — a
    // plain member CAN add by default. This test documents that default.
    const creator = await makeUser();
    const member = await makeUser();
    const candidate = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await addGroupMembers(created.groupId, member, [candidate]);
    expect(result.ok).toBe(true);
  });

  it("rejects an already-existing member as 'already_member' without erroring the whole call", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await addGroupMembers(created.groupId, creator, [member]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.addedMemberIds).toEqual([]);
    expect(result.rejectedMemberIds).toEqual([{ userId: member.toString(), reason: "already_member" }]);
  });

  it("rejects the whole call when adding would exceed the member cap", async () => {
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const tooMany = Array.from({ length: MAX_GROUP_MEMBERS }, () => new Types.ObjectId());
    const result = await addGroupMembers(created.groupId, creator, tooMany);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("member_cap_reached");
  });

  it("excludes a blocked candidate", async () => {
    const creator = await makeUser();
    const blockedCandidate = await makeUser();
    await Block.create({ blockerId: creator, blockedId: blockedCandidate });
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await addGroupMembers(created.groupId, creator, [blockedCandidate]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.addedMemberIds).toEqual([]);
    expect(result.rejectedMemberIds[0]?.reason).toBe("blocked");
  });

  it("increments the group's memberCount on a successful add", async () => {
    const creator = await makeUser();
    const candidate = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await addGroupMembers(created.groupId, creator, [candidate]);
    const group = await Group.findById(created.groupId);
    expect(group?.memberCount).toBe(2);
  });
});

describe("removeGroupMember", () => {
  it("decrements memberCount and removes the row", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await removeGroupMember(created.groupId, creator, member);
    expect(result.allowed).toBe(true);

    const row = await GroupMember.findOne({ groupId: created.groupId, userId: member });
    expect(row).toBeNull();
    const group = await Group.findById(created.groupId);
    expect(group?.memberCount).toBe(1);
  });
});

describe("leaveGroup", () => {
  it("deletes the group and its messages when the last member leaves", async () => {
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await Message.create({ groupId: created.groupId, senderId: creator, type: "text", text: "hi" });

    const result = await leaveGroup(created.groupId, creator);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.groupDeleted).toBe(true);

    expect(await Group.findById(created.groupId)).toBeNull();
    expect(await Message.countDocuments({ groupId: created.groupId })).toBe(0);
  });

  it("auto-promotes the longest-standing remaining member when the only admin leaves", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const memberB = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [memberA, memberB] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // memberA joined before memberB — insertMany above ran in that order,
    // giving memberA the earlier joinedAt.
    const result = await leaveGroup(created.groupId, creator);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.groupDeleted).toBe(false);

    const admins = await GroupMember.find({ groupId: created.groupId, role: "admin" });
    expect(admins).toHaveLength(1);
    expect(admins[0]?.userId.toString()).toBe(memberA.toString());
  });

  it("does not touch admin roles when a plain member leaves", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await leaveGroup(created.groupId, member);

    const admins = await GroupMember.find({ groupId: created.groupId, role: "admin" });
    expect(admins).toHaveLength(1);
    expect(admins[0]?.userId.toString()).toBe(creator.toString());
  });

  it("denies leaving a group you're not in", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await leaveGroup(created.groupId, outsider);
    expect(result.ok).toBe(false);
  });
});

describe("promoteToAdmin / demoteAdmin", () => {
  it("promotes a plain member to admin", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await promoteToAdmin(created.groupId, creator, member);
    const row = await GroupMember.findOne({ groupId: created.groupId, userId: member });
    expect(row?.role).toBe("admin");
  });

  it("demoting is never how a group becomes adminless — that's only reachable via leaveGroup", async () => {
    // canPromoteOrDemoteMember requires the ACTOR to already be an admin
    // and denies acting on yourself — so if there's only one admin, the
    // only person who could pass that gate is the target themselves,
    // which self-denial blocks first. Demoting the group's last admin
    // via this path is therefore not a reachable scenario to test
    // directly; leaveGroup's auto-promotion test (above) covers the
    // actual "sole admin disappears" case.
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await demoteAdmin(created.groupId, creator, creator);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("self");
  });

  it("allows demoting an admin when another admin remains", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await promoteToAdmin(created.groupId, creator, member);
    const result = await demoteAdmin(created.groupId, creator, member);
    expect(result.allowed).toBe(true);

    const row = await GroupMember.findOne({ groupId: created.groupId, userId: member });
    expect(row?.role).toBe("member");
  });
});

describe("deleteGroup", () => {
  it("cascades: removes the group, its members, and its messages", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await Message.create({ groupId: created.groupId, senderId: creator, type: "text", text: "hi" });

    const result = await deleteGroup(created.groupId, creator);
    expect(result.allowed).toBe(true);

    expect(await Group.findById(created.groupId)).toBeNull();
    expect(await GroupMember.countDocuments({ groupId: created.groupId })).toBe(0);
    expect(await Message.countDocuments({ groupId: created.groupId })).toBe(0);
  });

  it("denies deletion by a non-creator", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await deleteGroup(created.groupId, member);
    expect(result.allowed).toBe(false);

    expect(await Group.findById(created.groupId)).not.toBeNull();
  });
});

describe("getGroupMembersList", () => {
  it("denies a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const created = await createGroup(creator, { name: "Group", memberIds: [] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getGroupMembersList(created.groupId, outsider);
    expect(result.ok).toBe(false);
  });

  it("marks the viewer's own row isSelf and includes role for everyone", async () => {
    const creator = await makeUser({ name: "Creator Name" });
    const member = await makeUser({ name: "Member Name" });
    const created = await createGroup(creator, { name: "Group", memberIds: [member] });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getGroupMembersList(created.groupId, member);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const selfRow = result.members.find((m) => m.userId === member.toString());
    const creatorRow = result.members.find((m) => m.userId === creator.toString());
    expect(selfRow?.isSelf).toBe(true);
    expect(selfRow?.role).toBe("member");
    expect(creatorRow?.role).toBe("admin");
    expect(creatorRow?.isSelf).toBe(false);
  });
});

describe("getUserGroupList", () => {
  it("paginates without gaps or duplicates, most-recently-active first", async () => {
    const creator = await makeUser();
    const groupIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const created = await createGroup(creator, { name: `Group ${i}`, memberIds: [] });
      expect(created.ok).toBe(true);
      if (!created.ok) continue;
      groupIds.push(created.groupId);
      // Space out updatedAt so ordering is deterministic — same technique
      // proven in Phase 4's follow-list pagination test.
      await Group.updateOne(
        { _id: created.groupId },
        { $set: { updatedAt: new Date(Date.now() - i * 60_000) } },
        { timestamps: false }
      );
    }

    const firstPage = await getUserGroupList(creator, { limit: 2 });
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = await getUserGroupList(creator, { limit: 2, cursor: firstPage.nextCursor ?? undefined });
    expect(secondPage.items).toHaveLength(2);

    const thirdPage = await getUserGroupList(creator, { limit: 2, cursor: secondPage.nextCursor ?? undefined });
    expect(thirdPage.items).toHaveLength(1);
    expect(thirdPage.nextCursor).toBeNull();

    const allIds = [...firstPage.items, ...secondPage.items, ...thirdPage.items].map((g) => g.groupId);
    expect(new Set(allIds).size).toBe(5);
  });

  it("returns an empty page for a user in no groups", async () => {
    const user = await makeUser();
    const page = await getUserGroupList(user);
    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });
});

describe("Phase 8 — canAddMembers flag and admin-only settings", () => {
  it("getGroupInfo reports canAddMembers per whoCanAddMembers and role", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "G", memberIds: [member] });
    if (!created.ok) throw new Error("setup failed");

    // Default whoCanAddMembers is "all".
    const asMember = await getGroupInfo(created.groupId, member);
    if (asMember.ok) expect(asMember.info.canAddMembers).toBe(true);

    await updateGroupInfo(created.groupId, creator, { permissions: { whoCanAddMembers: "admins" } });
    const afterMember = await getGroupInfo(created.groupId, member);
    const afterAdmin = await getGroupInfo(created.groupId, creator);
    if (afterMember.ok) expect(afterMember.info.canAddMembers).toBe(false);
    if (afterAdmin.ok) expect(afterAdmin.info.canAddMembers).toBe(true);
  });

  it("lets a plain member rename under whoCanChangeInfo 'all', but never change the group's settings", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const created = await createGroup(creator, { name: "Original", memberIds: [member] });
    if (!created.ok) throw new Error("setup failed");
    await updateGroupInfo(created.groupId, creator, {
      permissions: { whoCanChangeInfo: "all", whoCanSendMessages: "admins" },
    });

    const rename = await updateGroupInfo(created.groupId, member, { name: "Renamed by member" });
    expect(rename.allowed).toBe(true);

    const settings = await updateGroupInfo(created.groupId, member, { permissions: { whoCanSendMessages: "all" } });
    expect(settings.allowed).toBe(false);
    if (!settings.allowed) expect(settings.reason).toBe("insufficient_role");

    // A mixed update is rejected as a whole — the name isn't changed either.
    const mixed = await updateGroupInfo(created.groupId, member, { name: "Sneaky", permissions: { whoCanAddMembers: "all" } });
    expect(mixed.allowed).toBe(false);

    const group = await Group.findById(created.groupId);
    expect(group?.name).toBe("Renamed by member");
    expect(group?.permissions.whoCanSendMessages).toBe("admins");
  });

  it("lets an admin save all four settings, including the approveNewMembers flag", async () => {
    const creator = await makeUser();
    const created = await createGroup(creator, { name: "G", memberIds: [] });
    if (!created.ok) throw new Error("setup failed");

    const result = await updateGroupInfo(created.groupId, creator, {
      permissions: { whoCanSendMessages: "admins", whoCanChangeInfo: "all", whoCanAddMembers: "admins", approveNewMembers: true },
    });
    expect(result.allowed).toBe(true);

    const info = await getGroupInfo(created.groupId, creator);
    if (info.ok) {
      expect(info.info.permissions).toMatchObject({
        whoCanSendMessages: "admins",
        whoCanChangeInfo: "all",
        whoCanAddMembers: "admins",
        approveNewMembers: true,
      });
    }
  });
});
