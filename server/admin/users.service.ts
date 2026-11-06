import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Report, Session } from "@/models/Misc";
import { ChannelVideo } from "@/models/ChannelVideo";
import { CommunityPost } from "@/models/Community";
import { AdminNote } from "@/models/admin/AdminNote";
import { AdminUser } from "@/models/admin/AdminUser";
import { AdminApproval } from "@/models/admin/AdminApproval";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { SignInWallet } from "@/models/SignInWallet";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { MoneyControl } from "@/models/beryva/MoneyControls";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { userBalance } from "@/server/beryva/naira/ledger";
import { kycStatus } from "@/server/beryva/naira/kyc.service";
import { auditNaira } from "@/server/beryva/naira/common";
import { effectiveLimits } from "@/server/beryva/controls";
import { activeRestriction, endAllSessions, setRestriction } from "@/server/services/account-restriction.service";
import { createSecurityNotification } from "@/server/services/notification.service";
import { parseUserAgent } from "@/lib/user-agent";
import { normalizePhoneNumber } from "@/lib/phone";
import { audit, adminFail, need, oid, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { toApprovalViews, type ApprovalView } from "@/server/admin/approvals.service";
import { escapeRegex, maskPhone, nairaOpRow, peopleById, sendRow, type AdminNairaOpRow, type AdminSendRow, type PersonRef } from "@/server/admin/views";
import { can, SUSPENSION_DAYS } from "@/lib/admin/config";
import { formatNaira } from "@/lib/beryva/naira/money";
import { SESSION_LIFETIME_MS } from "@/server/services/session.service";

/**
 * Phase A-1: people in the admin console. Search, the person's page, admin
 * notes, and the actions on them: force log out, warn, suspend, ban,
 * unban, freeze money (instant) and unfreeze (four-eyes, in
 * approvals.service.ts). Money details need users.view_money; a moderator
 * sees the profile, reports and notes only.
 */

export interface UserSearchRow extends PersonRef {
  /** Phase W-1: null for wallet-only accounts. */
  email: string | null;
  createdAt: string;
  restriction: "suspended" | "banned" | null;
  frozen: boolean;
  /** How the search matched: shown so an admin can tell why a row is here. */
  matchedBy: "username" | "email" | "phone" | "wallet" | "name";
}

export async function searchUsers(actor: AdminActor, raw: string): Promise<{ ok: true; items: UserSearchRow[] } | AdminFailure> {
  const denied = await need(actor, "users.view", "search_users");
  if (denied) return denied;
  await connectToDatabase();
  const q = raw.trim().slice(0, 120);
  if (q.length < 2) return { ok: true, items: [] };
  const found = new Map<string, UserSearchRow["matchedBy"]>();
  const add = (ids: Types.ObjectId[], by: UserSearchRow["matchedBy"]) => ids.forEach((id) => !found.has(id.toString()) && found.set(id.toString(), by));

  // A wallet address (EVM, Solana or Bitcoin), in the Beryva wallets or linked wallets. Money roles only.
  if (can(actor.role, "users.view_money") && /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44}|tb1[0-9a-z]{20,80})$/.test(q)) {
    const lower = q.toLowerCase();
    const [wallets, linked] = await Promise.all([
      BeryvaWallet.find({ $or: [{ "addresses.evm": { $in: [q, lower] } }, { "addresses.sol": q }, { "addresses.btc": q }] }).select("userId").lean(),
      LinkedWallet.find({ address: lower }).select("userId").lean(),
    ]);
    add([...wallets, ...linked].map((w) => w.userId), "wallet");
  }
  // Phase W-1: a sign-in wallet is how someone signs in (like an email), so any role that sees people can search it.
  if (/^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(q)) {
    const signins = await SignInWallet.find({ address: { $in: [q, q.toLowerCase()] } }).select("userId").lean();
    add(signins.map((w) => w.userId), "wallet");
  }
  const phone = /^[+\d][\d\s()-]{6,}$/.test(q) ? normalizePhoneNumber(q) : null;
  if (phone) add((await User.find({ phoneNumber: phone }).select("_id").limit(5).lean()).map((u) => u._id), "phone");
  if (q.includes("@") && !q.startsWith("@")) add((await User.find({ email: q.toLowerCase() }).select("_id").limit(5).lean()).map((u) => u._id), "email");
  const handle = q.replace(/^@/, "").toLowerCase();
  if (/^[a-z0-9._]{2,24}$/.test(handle)) {
    add((await User.find({ username: handle }).select("_id").lean()).map((u) => u._id), "username");
    add((await User.find({ username: { $regex: `^${escapeRegex(handle)}` } }).select("_id").limit(20).lean()).map((u) => u._id), "username");
  }
  if (found.size < 20 && !phone && !q.includes("@")) {
    add((await User.find({ name: { $regex: escapeRegex(q), $options: "i" } }).select("_id").limit(20).lean()).map((u) => u._id), "name");
  }
  const ids = Array.from(found.keys()).slice(0, 30).map((id) => new Types.ObjectId(id));
  const [users, controls] = await Promise.all([User.find({ _id: { $in: ids } }).select("name username avatarUrl email createdAt restriction").lean(), MoneyControl.find({ userId: { $in: ids } }).select("userId frozenAt").lean()]);
  const frozen = new Set(controls.filter((c) => c.frozenAt).map((c) => c.userId.toString()));
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  const items: UserSearchRow[] = [];
  for (const id of ids) {
    const u = byId.get(id.toString());
    if (!u) continue;
    items.push({
      userId: u._id.toString(),
      name: u.name,
      username: u.username,
      avatarUrl: u.avatarUrl ?? null,
      email: u.email ?? null,
      createdAt: u.createdAt.toISOString(),
      restriction: activeRestriction(u)?.kind ?? null,
      frozen: frozen.has(u._id.toString()),
      matchedBy: found.get(id.toString())!,
    });
  }
  await audit(actor, { action: "search_users", detail: `matched ${items.length}` });
  return { ok: true, items };
}

export interface AdminUserView {
  profile: PersonRef & {
    email: string | null;
    phone: string | null;
    phoneVerified: boolean;
    bio: string | null;
    hasChannel: boolean;
    createdAt: string;
    lastSeenAt: string | null;
    restriction: { kind: "suspended" | "banned"; until: string | null } | null;
    /** They're an admin themselves (their role). */
    adminRole: string | null;
    /** Phase W-1: the wallets that sign them in (public addresses). */
    signInWallets: { chain: "ethereum" | "solana"; address: string; addedAt: string; lastUsedAt: string | null }[];
  };
  sessions: { sessionId: string; label: string; createdAt: string; lastActiveAt: string }[];
  reports: { reportId: string; targetType: string; reason: string; status: string; createdAt: string; escalated: boolean }[];
  notes: { noteId: string; text: string; author: PersonRef | null; createdAt: string }[];
  /** Only for roles with users.view_money. */
  money: {
    kyc: { tier: number; tier2: { method: string; last4: string; legalName: string; verifiedAt: string } | null; tier3: { city: string; state: string; verifiedAt: string } | null; tier3Pending: boolean };
    naira: { balance: string; account: { bankName: string; accountNumber: string; accountName: string; provider: string } | null; ops: AdminNairaOpRow[] };
    limits: { perTransfer: string; dailyOut: string; tradePerOrder: string | null; tradeDaily: string | null; raisedUntil: string | null };
    frozen: { at: string; reason: string | null; by: PersonRef | null } | null;
    wallet: { evm: string; sol: string; btc: string } | null;
    linkedWallets: { address: string; chainId: number; nickname: string | null }[];
    sends: AdminSendRow[];
    approvals: ApprovalView[];
  } | null;
}

export async function getUser(actor: AdminActor, userId: string): Promise<{ ok: true; user: AdminUserView } | AdminFailure> {
  const denied = await need(actor, "users.view", "view_user", { type: "user", id: userId });
  if (denied) return denied;
  if (!validId(userId)) return adminFail("not_found", "That person doesn't exist.");
  await connectToDatabase();
  const id = new Types.ObjectId(userId);
  const user = await User.findById(id).select("+phoneNumber name username avatarUrl email phoneVerified bio hasChannel createdAt lastSeenAt restriction").lean();
  if (!user) return adminFail("not_found", "That person doesn't exist.");

  const [sessions, adminRow, notes, videoIds, postIds] = await Promise.all([
    Session.find({ userId: id, revokedAt: { $exists: false }, createdAt: { $gt: new Date(Date.now() - SESSION_LIFETIME_MS) } }).select("browser os userAgent deviceName createdAt lastActiveAt").sort({ lastActiveAt: -1 }).limit(50).lean(),
    AdminUser.findOne({ userId: id, revokedAt: null }).select("role").lean(),
    AdminNote.find({ userId: id }).sort({ createdAt: -1 }).limit(100).lean(),
    ChannelVideo.find({ authorId: id }).select("_id").limit(500).lean(),
    CommunityPost.find({ authorId: id }).select("_id").limit(2000).lean(),
  ]);
  const reports = await Report.find({
    $or: [
      { targetType: "user", targetId: id },
      { targetType: "video", targetId: { $in: videoIds.map((v) => v._id) } },
      { targetType: "community_post", targetId: { $in: postIds.map((p) => p._id) } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const people = await peopleById(notes.map((n) => n.authorId));
  const restriction = activeRestriction(user);

  const view: AdminUserView = {
    profile: {
      userId: user._id.toString(),
      name: user.name,
      username: user.username,
      avatarUrl: user.avatarUrl ?? null,
      email: user.email ?? null,
      phone: maskPhone(user.phoneNumber),
      phoneVerified: Boolean(user.phoneVerified),
      bio: user.bio ?? null,
      hasChannel: Boolean(user.hasChannel),
      createdAt: user.createdAt.toISOString(),
      lastSeenAt: user.lastSeenAt?.toISOString() ?? null,
      restriction: restriction ? { kind: restriction.kind, until: restriction.until?.toISOString() ?? null } : null,
      adminRole: adminRow?.role ?? null,
      signInWallets: (await SignInWallet.find({ userId: user._id }).sort({ addedAt: 1 }).lean()).map((w) => ({
        chain: w.chain,
        address: w.address,
        addedAt: w.addedAt.toISOString(),
        lastUsedAt: w.lastUsedAt?.toISOString() ?? null,
      })),
    },
    sessions: sessions.map((s) => ({
      sessionId: s._id.toString(),
      label: s.browser && s.os ? `${s.browser} on ${s.os}` : parseUserAgent(s.userAgent ?? s.deviceName).label,
      createdAt: s.createdAt.toISOString(),
      lastActiveAt: (s.lastActiveAt ?? s.createdAt).toISOString(),
    })),
    reports: reports.map((r) => ({ reportId: r._id.toString(), targetType: r.targetType, reason: r.reason, status: r.status, createdAt: r.createdAt.toISOString(), escalated: Boolean(r.escalatedAt) })),
    notes: notes.map((n) => ({ noteId: n._id.toString(), text: n.text, author: people.get(n.authorId.toString()) ?? null, createdAt: n.createdAt.toISOString() })),
    money: null,
  };

  if (can(actor.role, "users.view_money")) {
    const [kyc, balance, account, ops, wallet, linked, sends, control, approvals] = await Promise.all([
      kycStatus(id),
      userBalance(id),
      NairaAccount.findOne({ userId: id }).lean(),
      NairaOperation.find({ $or: [{ userId: id }, { counterpartyUserId: id }], status: { $ne: "draft" } }).sort({ createdAt: -1 }).limit(30).lean(),
      BeryvaWallet.findOne({ userId: id }).select("addresses").lean(),
      LinkedWallet.find({ userId: id }).select("address chainId nickname").lean(),
      BeryvaSend.find({ userId: id, status: { $ne: "draft" } }).sort({ createdAt: -1 }).limit(30).lean(),
      MoneyControl.findOne({ userId: id }).lean(),
      AdminApproval.find({ targetType: "user", targetId: userId }).sort({ requestedAt: -1 }).limit(20),
    ]);
    const opPeople = await peopleById([...ops.flatMap((o) => [o.userId, o.counterpartyUserId]), ...sends.map((s) => s.userId), control?.frozenBy]);
    const limits = effectiveLimits(kyc.tier, control);
    const t2 = kyc.kyc?.tier2;
    const t3 = kyc.kyc?.tier3;
    view.money = {
      kyc: {
        tier: kyc.tier,
        tier2: t2 ? { method: t2.method, last4: t2.last4, legalName: kyc.legalName ?? "", verifiedAt: t2.verifiedAt.toISOString() } : null,
        tier3: t3 ? { city: t3.address.city, state: t3.address.state, verifiedAt: t3.verifiedAt.toISOString() } : null,
        tier3Pending: kyc.kyc?.tier3Review?.status === "pending",
      },
      naira: {
        balance: formatNaira(balance),
        account: account ? { bankName: account.bankName, accountNumber: account.accountNumber, accountName: account.accountName, provider: account.provider } : null,
        ops: ops.map((o) => nairaOpRow(o as never, opPeople)),
      },
      limits: {
        perTransfer: formatNaira(limits.perTransfer),
        dailyOut: formatNaira(limits.dailyOut),
        tradePerOrder: limits.trade ? formatNaira(limits.trade.perOrder) : null,
        tradeDaily: limits.trade ? formatNaira(limits.trade.daily) : null,
        raisedUntil: control?.limits?.until && control.limits.until > new Date() ? control.limits.until.toISOString() : null,
      },
      frozen: control?.frozenAt ? { at: control.frozenAt.toISOString(), reason: control.frozenReason ?? null, by: control.frozenBy ? (opPeople.get(control.frozenBy.toString()) ?? null) : null } : null,
      wallet: wallet ? { evm: wallet.addresses.evm, sol: wallet.addresses.sol, btc: wallet.addresses.btc } : null,
      linkedWallets: linked.map((l) => ({ address: l.address, chainId: l.chainId, nickname: l.nickname ?? null })),
      sends: sends.map((s) => sendRow(s as never, opPeople)),
      approvals: await toApprovalViews(approvals, actor.userId),
    };
  }
  await audit(actor, { action: "view_user", targetType: "user", targetId: userId });
  return { ok: true, user: view };
}

async function loadTarget(actor: AdminActor, userId: string): Promise<{ ok: true; id: Types.ObjectId; username: string } | AdminFailure> {
  if (!validId(userId)) return adminFail("not_found", "That person doesn't exist.");
  const user = await User.findById(userId).select("username").lean();
  if (!user) return adminFail("not_found", "That person doesn't exist.");
  // No admin acts on their own account from the console.
  if (user._id.toString() === actor.userId) return adminFail("forbidden", "You can't do that to your own account.");
  return { ok: true, id: user._id, username: user.username };
}

export async function addNote(actor: AdminActor, userId: string, text: unknown): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "users.notes", "add_note", { type: "user", id: userId });
  if (denied) return denied;
  await connectToDatabase();
  if (!validId(userId) || !(await User.exists({ _id: userId }))) return adminFail("not_found", "That person doesn't exist.");
  const body = typeof text === "string" ? text.trim() : "";
  if (body.length < 2 || body.length > 2000) return adminFail("bad_input", "Write a note of up to 2000 characters.");
  const note = await AdminNote.create({ userId: oid(userId), authorId: oid(actor.userId), text: body });
  await audit(actor, { action: "add_note", targetType: "user", targetId: userId, detail: `note ${note._id}` });
  return { ok: true };
}

/** Logs one session (or all of them) out. Same as the person's own "log out" in Settings, Beryva devices included. */
export async function forceLogout(actor: AdminActor, userId: string, input: { sessionId?: string | null; reason: unknown }): Promise<{ ok: true; revoked: number } | AdminFailure> {
  const denied = await need(actor, "users.force_logout", "force_logout", { type: "user", id: userId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  await connectToDatabase();
  const target = await loadTarget(actor, userId);
  if (!target.ok) return target;
  let revoked: number;
  if (input.sessionId) {
    if (!validId(input.sessionId)) return adminFail("not_found", "That session doesn't exist.");
    const sid = new Types.ObjectId(input.sessionId);
    const res = await Session.updateOne({ _id: sid, userId: target.id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    if (res.modifiedCount === 0) return adminFail("not_found", "That session isn't active.");
    const { revokeBeryvaDevicesForSessions } = await import("@/server/beryva/lock/lock.service");
    await revokeBeryvaDevicesForSessions(target.id, [sid], {});
    revoked = 1;
  } else {
    revoked = await endAllSessions(target.id);
  }
  await audit(actor, { action: "force_logout", targetType: "user", targetId: userId, reason, detail: input.sessionId ? `session ${input.sessionId}` : `all sessions (${revoked})` });
  return { ok: true, revoked };
}

export type RestrictInput = { action: "warn" } | { action: "suspend"; days: number } | { action: "ban" } | { action: "unban" };

/** Warn, suspend, ban or lift a restriction. A suspension or ban ends every session at once. */
export async function restrictUser(actor: AdminActor, userId: string, input: RestrictInput & { reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "users.restrict", `user_${input.action}`, { type: "user", id: userId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  await connectToDatabase();
  const target = await loadTarget(actor, userId);
  if (!target.ok) return target;
  // Admins are restricted by revoking their role first (npm run admin:revoke), never from the console.
  if (input.action !== "warn" && input.action !== "unban" && (await AdminUser.exists({ userId: target.id, revokedAt: null }))) {
    return adminFail("forbidden", "That person is an admin. Revoke their admin role first.");
  }
  if (input.action === "warn") {
    await createSecurityNotification({ userId: target.id, type: "beryl_notice", detail: "warning" });
  } else if (input.action === "suspend") {
    if (!(SUSPENSION_DAYS as readonly number[]).includes(input.days)) return adminFail("bad_input", `Pick ${SUSPENSION_DAYS.join(", ")} days.`);
    await setRestriction(target.id, { kind: "suspended", until: new Date(Date.now() + input.days * 86400_000) });
  } else if (input.action === "ban") {
    await setRestriction(target.id, { kind: "banned", until: null });
  } else {
    const user = await User.findById(target.id).select("restriction").lean();
    if (!activeRestriction(user)) return adminFail("conflict", "They aren't suspended or banned.");
    await setRestriction(target.id, null);
  }
  await audit(actor, { action: `user_${input.action}`, targetType: "user", targetId: userId, reason, detail: input.action === "suspend" ? `${input.days} days` : null });
  return { ok: true };
}

/** Freezing is instant (it only stops money leaving). Unfreezing is four-eyes (approvals.service.ts). */
export async function freezeMoney(actor: AdminActor, userId: string, input: { reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "users.freeze_money", "freeze_money", { type: "user", id: userId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  await connectToDatabase();
  const target = await loadTarget(actor, userId);
  if (!target.ok) return target;
  const res = await MoneyControl.updateOne(
    { userId: target.id, $or: [{ frozenAt: null }, { frozenAt: { $exists: false } }] },
    { $set: { frozenAt: new Date(), frozenBy: oid(actor.userId), frozenReason: reason }, $setOnInsert: { userId: target.id } },
    { upsert: true }
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { modifiedCount: 0, upsertedCount: 0 };
    throw err;
  });
  if (res.modifiedCount === 0 && res.upsertedCount === 0) return adminFail("conflict", "Their money is already frozen.");
  await auditNaira({ userId: target.id, action: "money_frozen", context: { device: "BitKorra admin console" } });
  await createSecurityNotification({ userId: target.id, type: "beryl_notice", detail: "money_frozen" });
  await audit(actor, { action: "freeze_money", targetType: "user", targetId: userId, reason });
  return { ok: true };
}
