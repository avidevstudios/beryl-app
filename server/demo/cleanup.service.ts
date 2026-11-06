import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Block, Follow, Friendship } from "@/models/Relationship";
import { Chat } from "@/models/Chat";
import { Message } from "@/models/Message";
import { Group, GroupInvite, GroupJoinRequest, GroupMember } from "@/models/Group";
import { Status, StatusReaction, StatusReply, StatusView } from "@/models/Status";
import { Community, CommunityBookmark, CommunityMember, CommunityPost, CommunityPostLike } from "@/models/Community";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo, VideoComment, VideoHide, VideoLike, VideoShare, VideoView } from "@/models/ChannelVideo";
import { Call, Notification, Report, Session } from "@/models/Misc";
import { PhoneOtpCode } from "@/models/PhoneOtpCode";
import { SignInWallet } from "@/models/SignInWallet";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaChallenge } from "@/models/beryva/BeryvaChallenge";
import { BeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaPasskey } from "@/models/beryva/BeryvaPasskey";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { WalletLinkNonce } from "@/models/beryva/WalletLinkNonce";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { CreatorAccessCache } from "@/models/beryva/creator/CreatorChainEvent";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { NairaKyc } from "@/models/beryva/naira/NairaKyc";
import { DemoHandoff } from "@/models/demo/DemoHandoff";
import { releaseSlot } from "@/server/demo/pool.service";

/**
 * Phase DEMO: deleting demo visitors, by the daily job once their 24 hours
 * are up (or early, when their pool wallet is lent to a new visitor).
 * Everything that is theirs goes: the account and its sessions, their
 * chats, groups and community (with the cast's messages and posts in them,
 * which were copies made for this visitor), follows, statuses, posts,
 * notifications both ways and their money records. The pool wallet goes
 * back to the pool; what happened on chain stays on chain.
 *
 * Raw deletes on purpose: the services' delete paths would unpin IPFS
 * files and release paid posts, and the slot's paid post must stay.
 * Only demo visitors can be deleted here; anything else is refused.
 */
export async function deleteDemoAccount(userId: Types.ObjectId, opts: { keepSlot?: boolean } = {}): Promise<boolean> {
  await connectToDatabase();
  const user = await User.findById(userId).select("demo").lean();
  if (user?.demo?.role !== "visitor") return false;
  const id = user._id;

  // Their chats and groups, with every message in them (the cast's lines were written for this visitor).
  const chats = await Chat.find({ participantIds: id }).select("_id").lean();
  const chatIds = chats.map((c) => c._id);
  const memberships = await GroupMember.find({ userId: id }).select("groupId").lean();
  const groupIds = memberships.map((m) => m.groupId);
  // Only groups made by the demo (no real account can be in one: realm.ts keeps them apart).
  const demoGroups = await Group.find({ _id: { $in: groupIds } }).select("_id").lean();
  const demoGroupIds = demoGroups.map((g) => g._id);

  // Their communities: the seeded one (run by the cast for this visitor) and any they made.
  const communities = await Community.find({ $or: [{ slug: `demo-${id.toString()}` }, { ownerId: id }] }).select("_id").lean();
  const communityIds = communities.map((c) => c._id);
  const communityPosts = await CommunityPost.find({ $or: [{ communityId: { $in: communityIds } }, { authorId: id }] }).select("_id").lean();
  const postIds = communityPosts.map((p) => p._id);

  const statuses = await Status.find({ authorId: id }).select("_id").lean();
  const statusIds = statuses.map((s) => s._id);
  const videos = await ChannelVideo.find({ authorId: id }).select("_id").lean();
  const videoIds = videos.map((v) => v._id);

  // The cast's follower counts went up by one when this visitor was seeded.
  const followedCast = await Follow.find({ followerId: id }).select("followingId").lean();

  await Promise.all([
    Message.deleteMany({ $or: [{ chatId: { $in: chatIds } }, { groupId: { $in: demoGroupIds } }, { senderId: id }] }),
    Chat.deleteMany({ _id: { $in: chatIds } }),
    GroupMember.deleteMany({ $or: [{ groupId: { $in: demoGroupIds } }, { userId: id }] }),
    GroupInvite.deleteMany({ groupId: { $in: demoGroupIds } }),
    GroupJoinRequest.deleteMany({ $or: [{ groupId: { $in: demoGroupIds } }, { userId: id }] }),
    Group.deleteMany({ _id: { $in: demoGroupIds } }),
    CommunityPostLike.deleteMany({ $or: [{ postId: { $in: postIds } }, { userId: id }] }),
    CommunityBookmark.deleteMany({ $or: [{ postId: { $in: postIds } }, { userId: id }] }),
    CommunityPost.deleteMany({ _id: { $in: postIds } }),
    CommunityMember.deleteMany({ $or: [{ communityId: { $in: communityIds } }, { userId: id }] }),
    Community.deleteMany({ _id: { $in: communityIds } }),
    StatusView.deleteMany({ $or: [{ statusId: { $in: statusIds } }, { viewerId: id }] }),
    StatusReaction.deleteMany({ $or: [{ statusId: { $in: statusIds } }, { userId: id }] }),
    StatusReply.deleteMany({ $or: [{ statusId: { $in: statusIds } }, { authorId: id }] }),
    Status.deleteMany({ _id: { $in: statusIds } }),
    VideoLike.deleteMany({ $or: [{ videoId: { $in: videoIds } }, { userId: id }] }),
    VideoComment.deleteMany({ $or: [{ videoId: { $in: videoIds } }, { authorId: id }] }),
    VideoView.deleteMany({ $or: [{ videoId: { $in: videoIds } }, { viewerId: id }] }),
    VideoShare.deleteMany({ $or: [{ videoId: { $in: videoIds } }, { userId: id }] }),
    VideoHide.deleteMany({ $or: [{ videoId: { $in: videoIds } }, { userId: id }] }),
    ChannelVideo.deleteMany({ _id: { $in: videoIds } }),
    ChannelProfile.deleteMany({ userId: id }),
    Follow.deleteMany({ $or: [{ followerId: id }, { followingId: id }] }),
    Friendship.deleteMany({ $or: [{ userAId: id }, { userBId: id }] }),
    Block.deleteMany({ $or: [{ blockerId: id }, { blockedId: id }] }),
    Notification.deleteMany({ $or: [{ userId: id }, { actorId: id }] }),
    Call.deleteMany({ $or: [{ callerId: id }, { participantIds: id }, { calleeIds: id }] }),
    Report.deleteMany({ reporterId: id }),
    Session.deleteMany({ userId: id }),
    PhoneOtpCode.deleteMany({ userId: id }),
    SignInWallet.deleteMany({ userId: id }),
    BeryvaAccount.deleteMany({ userId: id }),
    BeryvaApproval.deleteMany({ userId: id }),
    BeryvaChallenge.deleteMany({ userId: id }),
    BeryvaDevice.deleteMany({ userId: id }),
    BeryvaPasskey.deleteMany({ userId: id }),
    BeryvaSend.deleteMany({ userId: id }),
    // Their own history rows; someone else's row naming them keeps the row and loses the name.
    BeryvaTransfer.deleteMany({ userId: id }),
    BeryvaTransfer.updateMany({ counterpartyUserId: id }, { $set: { counterpartyUserId: null } }),
    BeryvaUnlock.deleteMany({ userId: id }),
    BeryvaWallet.deleteMany({ userId: id }),
    LinkedWallet.deleteMany({ userId: id }),
    WalletAuditLog.deleteMany({ userId: id }),
    WalletLinkNonce.deleteMany({ userId: id }),
    // Their tips and unlocks: the cast's dashboard keeps what the chain says, not who the visitor was.
    CreatorPayment.deleteMany({ payerUserId: id }),
    CreatorAccessCache.deleteMany({ userId: id }),
    NairaAccount.deleteMany({ userId: id }),
    NairaKyc.deleteMany({ userId: id }),
    DemoHandoff.deleteMany({ userId: id }),
  ]);
  const castIds = followedCast.map((f) => f.followingId);
  if (castIds.length) await ChannelProfile.updateMany({ userId: { $in: castIds }, followerCount: { $gt: 0 } }, { $inc: { followerCount: -1, followingCount: -1 } });
  if (!opts.keepSlot) await releaseSlot(id);
  await User.deleteOne({ _id: id, "demo.role": "visitor" });
  return true;
}

/** The daily job: every demo visitor past their 24 hours. */
export async function deleteExpiredDemoAccounts(now = new Date(), max = 500): Promise<number> {
  await connectToDatabase();
  const expired = await User.find({ "demo.role": "visitor", "demo.expiresAt": { $lte: now } })
    .select("_id")
    .limit(max)
    .lean();
  let deleted = 0;
  for (const u of expired) {
    if (await deleteDemoAccount(u._id)) deleted++;
  }
  return deleted;
}
