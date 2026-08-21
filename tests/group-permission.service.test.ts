import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Group, GroupMember } from "@/models/Group";
import {
  getGroupMembership,
  getGroupMembershipsForUsers,
  canSendGroupMessage,
  canChangeGroupInfo,
  canAddGroupMembers,
  canRemoveGroupMember,
  canPromoteOrDemoteMember,
  canDeleteGroup,
} from "@/server/services/group-permission.service";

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

interface SeedGroupOptions {
  whoCanSendMessages?: "all" | "admins";
  whoCanChangeInfo?: "all" | "admins";
  whoCanAddMembers?: "all" | "admins";
}

async function seedGroup(creator: Types.ObjectId, members: Types.ObjectId[] = [], options: SeedGroupOptions = {}) {
  const group = await Group.create({
    name: "Test Group",
    createdBy: creator,
    memberCount: 1 + members.length,
    permissions: {
      whoCanSendMessages: options.whoCanSendMessages ?? "all",
      whoCanChangeInfo: options.whoCanChangeInfo ?? "admins",
      whoCanAddMembers: options.whoCanAddMembers ?? "all",
      approveNewMembers: false,
    },
  });
  await GroupMember.insertMany([
    { groupId: group._id, userId: creator, role: "admin" },
    ...members.map((id) => ({ groupId: group._id, userId: id, role: "member" as const })),
  ]);
  return group._id;
}

describe("getGroupMembership", () => {
  it("reports isCreator only for the actual creator", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member]);

    const creatorMembership = await getGroupMembership(groupId, creator);
    expect(creatorMembership.isCreator).toBe(true);
    expect(creatorMembership.role).toBe("admin");

    const memberMembership = await getGroupMembership(groupId, member);
    expect(memberMembership.isCreator).toBe(false);
    expect(memberMembership.role).toBe("member");
  });

  it("reports isMember false for a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await seedGroup(creator);

    const membership = await getGroupMembership(groupId, outsider);
    expect(membership.isMember).toBe(false);
    expect(membership.role).toBeNull();
  });
});

describe("getGroupMembershipsForUsers (batch)", () => {
  it("matches getGroupMembership called individually for each user", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const outsider = await makeUser();
    const groupId = await seedGroup(creator, [member]);

    const batch = await getGroupMembershipsForUsers(groupId, [creator, member, outsider]);
    const individualCreator = await getGroupMembership(groupId, creator);
    const individualMember = await getGroupMembership(groupId, member);
    const individualOutsider = await getGroupMembership(groupId, outsider);

    expect(batch.get(creator.toString())).toEqual(individualCreator);
    expect(batch.get(member.toString())).toEqual(individualMember);
    expect(batch.get(outsider.toString())).toEqual(individualOutsider);
  });

  it("returns an empty map for an empty input", async () => {
    const creator = await makeUser();
    const groupId = await seedGroup(creator);
    const batch = await getGroupMembershipsForUsers(groupId, []);
    expect(batch.size).toBe(0);
  });
});

describe("canSendGroupMessage", () => {
  it("denies a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await seedGroup(creator);
    const result = await canSendGroupMessage(groupId, outsider);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("not_member");
  });

  it("allows any member under the 'all' policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member], { whoCanSendMessages: "all" });
    const result = await canSendGroupMessage(groupId, member);
    expect(result.allowed).toBe(true);
  });

  it("denies a plain member and allows an admin under the 'admins' policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member], { whoCanSendMessages: "admins" });

    const memberResult = await canSendGroupMessage(groupId, member);
    expect(memberResult.allowed).toBe(false);
    expect(memberResult.reason).toBe("insufficient_role");

    const adminResult = await canSendGroupMessage(groupId, creator);
    expect(adminResult.allowed).toBe(true);
  });
});

describe("canChangeGroupInfo / canAddGroupMembers", () => {
  it("denies a plain member under an 'admins' whoCanChangeInfo policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member], { whoCanChangeInfo: "admins" });
    const result = await canChangeGroupInfo(groupId, member);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("insufficient_role");
  });

  it("allows a plain member to add members under an 'all' whoCanAddMembers policy", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member], { whoCanAddMembers: "all" });
    const result = await canAddGroupMembers(groupId, member);
    expect(result.allowed).toBe(true);
  });
});

describe("canRemoveGroupMember", () => {
  it("denies self-removal (leaveGroup should be used instead)", async () => {
    const creator = await makeUser();
    const groupId = await seedGroup(creator);
    const result = await canRemoveGroupMember(groupId, creator, creator);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("self");
  });

  it("denies a plain member removing anyone", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const memberB = await makeUser();
    const groupId = await seedGroup(creator, [memberA, memberB]);

    const result = await canRemoveGroupMember(groupId, memberA, memberB);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("insufficient_role");
  });

  it("allows an admin to remove a plain member", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member]);

    const result = await canRemoveGroupMember(groupId, creator, member);
    expect(result.allowed).toBe(true);
  });

  it("denies a non-creator admin removing another admin", async () => {
    const creator = await makeUser();
    const otherAdmin = await makeUser();
    const groupId = await seedGroup(creator, [otherAdmin]);
    await GroupMember.updateOne({ groupId, userId: otherAdmin }, { $set: { role: "admin" } });

    // A third admin (also not the creator) tries to remove otherAdmin.
    const thirdAdmin = await makeUser();
    await GroupMember.create({ groupId, userId: thirdAdmin, role: "admin" });

    const result = await canRemoveGroupMember(groupId, thirdAdmin, otherAdmin);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("insufficient_role");
  });

  it("allows the creator to remove another admin", async () => {
    const creator = await makeUser();
    const otherAdmin = await makeUser();
    const groupId = await seedGroup(creator, [otherAdmin]);
    await GroupMember.updateOne({ groupId, userId: otherAdmin }, { $set: { role: "admin" } });

    const result = await canRemoveGroupMember(groupId, creator, otherAdmin);
    expect(result.allowed).toBe(true);
  });
});

describe("canPromoteOrDemoteMember", () => {
  it("denies a plain member promoting anyone", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const memberB = await makeUser();
    const groupId = await seedGroup(creator, [memberA, memberB]);

    const result = await canPromoteOrDemoteMember(groupId, memberA, memberB);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("insufficient_role");
  });

  it("allows an admin to promote a member", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await seedGroup(creator, [member]);

    const result = await canPromoteOrDemoteMember(groupId, creator, member);
    expect(result.allowed).toBe(true);
  });

  it("denies acting on yourself", async () => {
    const creator = await makeUser();
    const groupId = await seedGroup(creator);
    const result = await canPromoteOrDemoteMember(groupId, creator, creator);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("self");
  });
});

describe("canDeleteGroup", () => {
  it("denies a non-creator admin", async () => {
    const creator = await makeUser();
    const otherAdmin = await makeUser();
    const groupId = await seedGroup(creator, [otherAdmin]);
    await GroupMember.updateOne({ groupId, userId: otherAdmin }, { $set: { role: "admin" } });

    const result = await canDeleteGroup(groupId, otherAdmin);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("insufficient_role");
  });

  it("allows the creator", async () => {
    const creator = await makeUser();
    const groupId = await seedGroup(creator);
    const result = await canDeleteGroup(groupId, creator);
    expect(result.allowed).toBe(true);
  });
});
