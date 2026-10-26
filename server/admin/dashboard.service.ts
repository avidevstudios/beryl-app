import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Report } from "@/models/Misc";
import { NairaKyc } from "@/models/beryva/naira/NairaKyc";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaReconciliation } from "@/models/beryva/naira/NairaReconciliation";
import { NairaWebhookEvent } from "@/models/beryva/naira/NairaWebhookEvent";
import { Dispute } from "@/models/admin/Dispute";
import { AdminApproval } from "@/models/admin/AdminApproval";
import { Takedown } from "@/models/admin/Takedown";
import { treasuryAddresses, treasuryBalance } from "@/server/beryva/naira/treasury";
import { sendChains } from "@/server/beryva/send/chains";
import { fmtAsset } from "@/server/beryva/send/views";
import { activePauses, type PauseView } from "@/server/beryva/controls";
import { need, oid, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { STUCK_MINUTES } from "@/server/admin/views";
import { can, DISPUTE_CLOSED, FOUR_EYES_KINDS, FOUR_EYES_PERMISSION } from "@/lib/admin/config";

/**
 * Phase A-1: the console's dashboard. Each section only appears for roles
 * that can act on it. Counts are read live (small collections, indexed
 * filters); treasury balances are read from the test networks and shown
 * as unknown when a network doesn't answer.
 */
export interface DashboardView {
  people: { new24h: number; new7d: number; restricted: number };
  moderation: { openReports: number; escalated: number; openTakedowns: number } | null;
  kyc: { pending: number; oldestAt: string | null } | null;
  disputes: { open: number; unassigned: number } | null;
  money: {
    failed24h: { sends: number; swaps: number; naira: number };
    stuck: { sends: number; naira: number };
    webhooks: { unverified24h: number; unprocessed: number } | null;
    lastReconciliation: { at: string; ok: boolean; problems: number } | null;
    treasury: { network: string; asset: string; address: string; balance: string | null }[] | null;
  } | null;
  approvalsWaiting: number;
  pauses: PauseView[];
}

const H = 3600_000;

async function treasuryView(): Promise<NonNullable<DashboardView["money"]>["treasury"]> {
  const a = treasuryAddresses();
  if (!a) return null;
  const eth = await sendChains()
    .evm.nativeBalance(a.evm)
    .then((b) => `${fmtAsset("ETH", b, 6)} ETH`)
    .catch(() => null);
  const [usdc, btc] = await Promise.all([treasuryBalance("USDC").catch(() => null), treasuryBalance("BTC").catch(() => null)]);
  return [
    { network: "Ethereum Sepolia", asset: "ETH (gas)", address: a.evm, balance: eth },
    { network: "Ethereum Sepolia", asset: "USDC", address: a.evm, balance: usdc === null ? null : `${fmtAsset("USDC", usdc, 2)} USDC` },
    { network: "Bitcoin signet", asset: "BTC", address: a.btc, balance: btc === null ? null : `${fmtAsset("BTC", btc, 8)} BTC` },
  ];
}

export async function dashboard(actor: AdminActor): Promise<{ ok: true; dashboard: DashboardView } | AdminFailure> {
  const denied = await need(actor, "dashboard.view", "view_dashboard");
  if (denied) return denied;
  await connectToDatabase();
  const now = Date.now();
  const since24 = new Date(now - 24 * H);
  const stuckBefore = new Date(now - STUCK_MINUTES * 60_000);

  const [new24h, new7d, restricted, pauses] = await Promise.all([
    User.countDocuments({ createdAt: { $gte: since24 } }),
    User.countDocuments({ createdAt: { $gte: new Date(now - 7 * 24 * H) } }),
    User.countDocuments({ restriction: { $ne: null } }),
    activePauses(),
  ]);
  const view: DashboardView = { people: { new24h, new7d, restricted }, moderation: null, kyc: null, disputes: null, money: null, approvalsWaiting: 0, pauses };

  if (can(actor.role, "moderation.act")) {
    const reported = { targetType: { $in: ["video", "community_post"] }, status: "open" };
    const [open, escalated, takedowns] = await Promise.all([
      Report.distinct("targetId", reported).then((ids) => ids.length),
      Report.distinct("targetId", { ...reported, escalatedAt: { $ne: null } }).then((ids) => ids.length),
      Takedown.countDocuments({ status: "open" }),
    ]);
    view.moderation = { openReports: open, escalated, openTakedowns: takedowns };
  }
  if (can(actor.role, "kyc.review")) {
    const [pending, oldest] = await Promise.all([
      NairaKyc.countDocuments({ tier3: null, "tier3Review.status": "pending" }),
      NairaKyc.findOne({ tier3: null, "tier3Review.status": "pending" }).sort({ "tier3Review.submittedAt": 1 }).select("tier3Review.submittedAt").lean(),
    ]);
    view.kyc = { pending, oldestAt: oldest?.tier3Review?.submittedAt.toISOString() ?? null };
  }
  if (can(actor.role, "disputes.view")) {
    const [open, unassigned] = await Promise.all([Dispute.countDocuments({ state: { $nin: DISPUTE_CLOSED } }), Dispute.countDocuments({ state: { $nin: DISPUTE_CLOSED }, assignedTo: null })]);
    view.disputes = { open, unassigned };
  }
  if (can(actor.role, "money.view")) {
    const [sendsFailed, swapsFailed, nairaFailed, sendsStuck, nairaStuck, last, unverified, unprocessed, treasury] = await Promise.all([
      BeryvaSend.countDocuments({ status: "failed", updatedAt: { $gte: since24 }, kind: { $nin: ["swap", "approve"] } }),
      BeryvaSend.countDocuments({ status: "failed", updatedAt: { $gte: since24 }, kind: { $in: ["swap", "approve"] } }),
      NairaOperation.countDocuments({ status: "failed", updatedAt: { $gte: since24 } }),
      BeryvaSend.countDocuments({ status: { $in: ["broadcasting", "pending"] }, broadcastAt: { $lt: stuckBefore } }),
      NairaOperation.countDocuments({ status: { $in: ["confirming", "processing"] }, updatedAt: { $lt: stuckBefore } }),
      can(actor.role, "money.reconcile") ? NairaReconciliation.findOne({}).sort({ startedAt: -1 }).select("startedAt ok problems").lean() : Promise.resolve(null),
      NairaWebhookEvent.countDocuments({ signatureValid: false, receivedAt: { $gte: since24 } }),
      NairaWebhookEvent.countDocuments({ signatureValid: true, processedAt: null }),
      treasuryView(),
    ]);
    view.money = {
      failed24h: { sends: sendsFailed, swaps: swapsFailed, naira: nairaFailed },
      stuck: { sends: sendsStuck, naira: nairaStuck },
      webhooks: can(actor.role, "money.webhooks") ? { unverified24h: unverified, unprocessed } : null,
      lastReconciliation: last ? { at: last.startedAt.toISOString(), ok: last.ok, problems: last.problems.length } : null,
      treasury,
    };
  }
  const kinds = FOUR_EYES_KINDS.filter((k) => can(actor.role, FOUR_EYES_PERMISSION[k]));
  if (kinds.length) {
    view.approvalsWaiting = await AdminApproval.countDocuments({ kind: { $in: kinds }, status: "pending", expiresAt: { $gt: new Date() }, requestedBy: { $ne: oid(actor.userId) } });
  }
  return { ok: true, dashboard: view };
}
