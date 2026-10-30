import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message } from "@/models/Message";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { GroupMember } from "@/models/Group";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { getChatIfParticipant } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import { canSendGroupMessage, getGroupMembership } from "@/server/services/group-permission.service";
import { createChatMessage, sendMessage } from "@/server/services/message.service";
import { createGroupMessage, sendGroupMessage } from "@/server/services/group-message.service";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { fmtAsset } from "@/server/beryva/send/views";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-5: crypto in chat. A send can start from a 1:1 chat or a group
 * (picking a member there). The same checks as a normal message apply,
 * at review and again when the payment message is posted: you must be in
 * the conversation and allowed to write in it, and the recipient must be
 * the other person (1:1) or a member (group).
 *
 * After the send reaches the network, a "payment" message goes into the
 * conversation from the sender. It only points at the send; both sides'
 * bubbles read its live status from Beryva and get "payment:updated" on
 * the conversation's realtime topic when it changes.
 */
export type ChatContext = { chatId?: string; groupId?: string };
export type ChatCheck = { ok: true; chatId: Types.ObjectId | null; groupId: Types.ObjectId | null } | { ok: false; reason: "not_in_chat" | "cannot_message" };

const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

export async function checkChatPayment(senderId: Types.ObjectId, recipientId: Types.ObjectId, ctx: ChatContext): Promise<ChatCheck> {
  await connectToDatabase();
  if (ctx.chatId) {
    if (!Types.ObjectId.isValid(ctx.chatId)) return { ok: false, reason: "not_in_chat" };
    const chat = await getChatIfParticipant(ctx.chatId, senderId);
    if (!chat || !chat.participantIds.some((p) => p.equals(recipientId)) || recipientId.equals(senderId)) return { ok: false, reason: "not_in_chat" };
    const permission = await canMessage(senderId, recipientId);
    if (!permission.allowed) return { ok: false, reason: "cannot_message" };
    return { ok: true, chatId: chat._id, groupId: null };
  }
  if (ctx.groupId) {
    if (!Types.ObjectId.isValid(ctx.groupId) || recipientId.equals(senderId)) return { ok: false, reason: "not_in_chat" };
    const [allowed, member] = await Promise.all([canSendGroupMessage(ctx.groupId, senderId), getGroupMembership(ctx.groupId, recipientId)]);
    if (!member.isMember) return { ok: false, reason: "not_in_chat" };
    if (!allowed.allowed) return { ok: false, reason: allowed.reason === "not_member" ? "not_in_chat" : "cannot_message" };
    return { ok: true, chatId: null, groupId: oid(ctx.groupId) };
  }
  return { ok: false, reason: "not_in_chat" };
}

export function paymentText(send: Pick<IBeryvaSend, "asset" | "amount">): string {
  return `Sent ${fmtAsset(send.asset, send.amount)} ${walletAsset(send.asset)!.symbol}`;
}

/**
 * Posts the payment bubble once the send is on the network. Permissions
 * are checked again (they can change between review and confirm); if
 * they no longer allow it, the send still stands and only the bubble is
 * skipped. Never throws.
 */
export async function postPaymentMessage(send: IBeryvaSend): Promise<void> {
  try {
    if (!send.chat || send.chat.messageId || !send.recipient.userId) return;
    const check = await checkChatPayment(send.userId, send.recipient.userId, {
      chatId: send.chat.chatId?.toString(),
      groupId: send.chat.groupId?.toString(),
    });
    if (!check.ok) return;
    // Claim the slot first so two submits can't post two bubbles.
    const marker = new Types.ObjectId();
    const claimed = await BeryvaSend.updateOne({ _id: send._id, "chat.messageId": null }, { $set: { "chat.messageId": marker } });
    if (claimed.modifiedCount === 0) return;
    const fields = {
      type: "payment" as const,
      text: paymentText(send),
      attachments: [],
      payment: { sendId: send._id, recipientId: send.recipient.userId, asset: send.asset, amount: send.amount },
    };
    const view = check.chatId
      ? await createChatMessage({ _id: check.chatId }, send.userId, send.recipient.userId, fields)
      : await createGroupMessage(check.groupId!, send.userId, fields);
    await BeryvaSend.updateOne({ _id: send._id }, { $set: { "chat.messageId": new Types.ObjectId(view.messageId) } });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[beryva] couldn't post the payment message; the send itself went through.", err instanceof Error ? err.message : err);
  }
}

/** Tells both sides' open chats that a payment's status changed. Never throws. */
export async function publishPaymentUpdate(send: Pick<IBeryvaSend, "_id" | "chat" | "status" | "confirmations">): Promise<void> {
  if (!send.chat?.messageId) return;
  const topic = send.chat.chatId ? `chat:${send.chat.chatId.toString()}` : send.chat.groupId ? `group:${send.chat.groupId.toString()}` : null;
  if (!topic) return;
  try {
    await realtimeProvider.publish(topic, "payment:updated", { paymentId: send._id.toString(), status: send.status, confirmations: send.confirmations });
  } catch {
    // The bubble also polls while pending.
  }
}

/** Who may see a payment bubble's status: anyone in the conversation it was posted in. */
export async function canSeePayment(viewerId: Types.ObjectId, sendId: string): Promise<IBeryvaSend | null> {
  if (!Types.ObjectId.isValid(sendId)) return null;
  await connectToDatabase();
  const send = await BeryvaSend.findById(sendId);
  if (!send?.chat?.messageId) return null;
  const message = await Message.findOne({ _id: send.chat.messageId, "payment.sendId": send._id, deletedAt: { $exists: false } }).select("chatId groupId").lean();
  if (!message) return null;
  if (message.chatId) return (await getChatIfParticipant(message.chatId, viewerId)) ? send : null;
  if (message.groupId) return (await getGroupMembership(message.groupId, viewerId)).isMember ? send : null;
  return null;
}

/**
 * Who you can pick to pay in a chat: the other person (1:1) or the
 * group's other members, without anyone blocked either way, and whether
 * each has a Beryva wallet yet (to offer an invite instead). Members of
 * the conversation only.
 */
export async function chatPaymentMembers(
  viewerId: Types.ObjectId,
  ctx: ChatContext
): Promise<{ ok: true; members: { userId: string; name: string; username: string; avatarUrl: string | null; hasWallet: boolean }[] } | { ok: false; reason: "not_in_chat" }> {
  await connectToDatabase();
  let ids: Types.ObjectId[] = [];
  if (ctx.chatId && Types.ObjectId.isValid(ctx.chatId)) {
    const chat = await getChatIfParticipant(ctx.chatId, viewerId);
    if (!chat) return { ok: false, reason: "not_in_chat" };
    ids = chat.participantIds.filter((p) => !p.equals(viewerId));
  } else if (ctx.groupId && Types.ObjectId.isValid(ctx.groupId)) {
    if (!(await getGroupMembership(ctx.groupId, viewerId)).isMember) return { ok: false, reason: "not_in_chat" };
    const rows = await GroupMember.find({ groupId: oid(ctx.groupId), userId: { $ne: viewerId } }).select("userId").limit(300).lean();
    ids = rows.map((r) => r.userId);
  } else {
    return { ok: false, reason: "not_in_chat" };
  }
  const [users, blocks, wallets] = await Promise.all([
    User.find({ _id: { $in: ids } }).select("name username avatarUrl").sort({ name: 1 }).lean(),
    Block.find({ $or: [{ blockerId: viewerId, blockedId: { $in: ids } }, { blockedId: viewerId, blockerId: { $in: ids } }] }).select("blockerId blockedId").lean(),
    BeryvaWallet.find({ userId: { $in: ids } }).select("userId").lean(),
  ]);
  const blocked = new Set(blocks.map((b) => (b.blockerId.equals(viewerId) ? b.blockedId : b.blockerId).toString()));
  const withWallet = new Set(wallets.map((w) => w.userId.toString()));
  return {
    ok: true,
    members: users
      .filter((u) => !blocked.has(u._id.toString()))
      .map((u) => ({ userId: u._id.toString(), name: u.name, username: u.username, avatarUrl: u.avatarUrl ?? null, hasWallet: withWallet.has(u._id.toString()) })),
  };
}

export interface PaymentStatusView {
  paymentId: string;
  status: IBeryvaSend["status"];
  confirmations: number;
  isSender: boolean;
  isRecipient: boolean;
  /** The viewer's own history row (opens the receipt), when they're the sender or the recipient. */
  transferId: string | null;
}

/** A payment bubble's live status, for anyone in its conversation (no addresses or hashes). */
export async function paymentStatus(viewerId: Types.ObjectId, sendId: string): Promise<PaymentStatusView | null> {
  const send = await canSeePayment(viewerId, sendId);
  if (!send) return null;
  const { refreshSend } = await import("@/server/beryva/send/tracker");
  const fresh = await refreshSend(send).catch(() => send);
  const isSender = fresh.userId.equals(viewerId);
  const isRecipient = Boolean(fresh.recipient.userId?.equals(viewerId));
  let transferId: string | null = null;
  if (isSender || isRecipient) {
    const { BeryvaTransfer } = await import("@/models/beryva/BeryvaTransfer");
    const row = await BeryvaTransfer.findOne({ userId: viewerId, sendId: fresh._id, direction: isSender ? "out" : "in" }).select("_id").lean();
    transferId = row ? row._id.toString() : null;
  }
  return { paymentId: fresh._id.toString(), status: fresh.status, confirmations: fresh.confirmations, isSender, isRecipient, transferId };
}

export const INVITE_TEXT = "I'd like to send you crypto on BitKorra. Open the Wallet tab and create your BitKorra wallet, then I can send it to you.";

/** "They don't have a Beryva wallet yet": send them an invite in the same conversation, as an ordinary message. */
export async function inviteToBeryva(senderId: Types.ObjectId, ctx: ChatContext): Promise<{ ok: true } | { ok: false; reason: "not_in_chat" | "cannot_message" }> {
  if (ctx.chatId) {
    const res = await sendMessage(ctx.chatId, senderId, INVITE_TEXT);
    return res.ok ? { ok: true } : { ok: false, reason: res.reason === "not_participant" ? "not_in_chat" : "cannot_message" };
  }
  if (ctx.groupId) {
    const res = await sendGroupMessage(ctx.groupId, senderId, INVITE_TEXT);
    return res.ok ? { ok: true } : { ok: false, reason: res.reason === "not_member" ? "not_in_chat" : "cannot_message" };
  }
  return { ok: false, reason: "not_in_chat" };
}
