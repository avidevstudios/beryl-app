import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { CreatorChainEvent } from "@/models/beryva/creator/CreatorChainEvent";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { PaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorIndexCursor } from "@/models/beryva/creator/CreatorChainEvent";
import { addressesOf, userOfAddress } from "@/server/beryva/creator/people";
import { indexCreatorEvents } from "@/server/beryva/creator/indexer";
import { creatorLimited, oid, type CreatorFailure } from "@/server/beryva/creator/common";
import { toPaidView, type PaidPostView } from "@/server/beryva/creator/post-views";
import { assetLabel, CHAIN_LABELS, txExplorerUrl, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";

/**
 * Phase W-2: the creator dashboard, built from the chains' own events (the
 * index in indexer.ts, refreshed at most every 30 seconds per chain):
 * earnings per chain and coin (after the protocol fee), top supporters,
 * and recent tips and sales with explorer links. Notes come from Beryl's
 * own records (they're never on chain).
 */
export interface EarningView {
  chain: CreatorChain;
  chainLabel: string;
  asset: CreatorAsset;
  assetLabel: string;
  /** What reached the creator (base units), and as text. */
  total: string;
  totalText: string;
  tips: number;
  sales: number;
}

export interface SupporterView {
  address: string;
  chain: CreatorChain;
  user: { userId: string; name: string; username: string; avatarUrl: string | null } | null;
  count: number;
  totals: { asset: CreatorAsset; text: string }[];
}

export interface ActivityView {
  kind: "tip" | "sale";
  chain: CreatorChain;
  asset: CreatorAsset;
  amountText: string;
  from: { address: string; name: string | null; username: string | null };
  note: string | null;
  at: string;
  explorerUrl: string;
}

export interface DashboardView {
  earnings: EarningView[];
  supporters: SupporterView[];
  recent: ActivityView[];
  paidPosts: (PaidPostView & { sales: number })[];
  /** When each chain's events were last read, and whether it answered. */
  sync: { chain: CreatorChain; lastRunAt: string | null; ok: boolean }[];
  addresses: { chain: CreatorChain; address: string }[];
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export async function creatorDashboard(userId: string): Promise<{ ok: true; dashboard: DashboardView } | CreatorFailure> {
  const limited = await creatorLimited("dashboard", userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(userId);
  await indexCreatorEvents();
  const [sol, evm] = await Promise.all([addressesOf(me, "solana"), addressesOf(me, "sepolia")]);
  const mine = [...sol.map((a) => ({ chain: "solana" as const, address: a.address })), ...evm.map((a) => ({ chain: "sepolia" as const, address: a.address }))];
  const events = mine.length
    ? await CreatorChainEvent.find({
        name: { $in: ["TipSent", "PostPurchased"] },
        $or: [{ chain: "solana", creator: { $in: sol.map((a) => a.address) } }, { chain: "sepolia", creator: { $in: evm.map((a) => a.address) } }],
      })
        .sort({ at: -1 })
        .limit(2_000)
        .lean()
    : [];

  const earn = new Map<string, { total: bigint; tips: number; sales: number; chain: CreatorChain; asset: CreatorAsset }>();
  const fans = new Map<string, { chain: CreatorChain; address: string; count: number; totals: Map<CreatorAsset, bigint> }>();
  for (const e of events) {
    if (!e.asset || !e.amount) continue;
    const net = BigInt(e.amount) - BigInt(e.fee ?? "0");
    const k = `${e.chain}:${e.asset}`;
    const row = earn.get(k) ?? { total: 0n, tips: 0, sales: 0, chain: e.chain, asset: e.asset };
    row.total += net;
    if (e.name === "TipSent") row.tips++;
    else row.sales++;
    earn.set(k, row);
    if (e.payer) {
      const fk = `${e.chain}:${e.payer}`;
      const f = fans.get(fk) ?? { chain: e.chain, address: e.payer, count: 0, totals: new Map() };
      f.count++;
      f.totals.set(e.asset, (f.totals.get(e.asset) ?? 0n) + BigInt(e.amount));
      fans.set(fk, f);
    }
  }

  const top = [...fans.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  const recentRows = events.slice(0, 20);
  const people = new Map<string, Types.ObjectId | null>();
  for (const a of new Set([...top.map((t) => `${t.chain}:${t.address}`), ...recentRows.map((r) => `${r.chain}:${r.payer}`)])) {
    const [chain, address] = a.split(/:(.+)/) as [CreatorChain, string];
    if (address && address !== "null") people.set(a, await userOfAddress(chain, address));
  }
  const ids = [...people.values()].filter((x): x is Types.ObjectId => Boolean(x));
  const users = ids.length ? await User.find({ _id: { $in: ids } }).select("name username avatarUrl").lean() : [];
  const userBy = new Map(users.map((u) => [u._id.toString(), u]));
  const personAt = (chain: CreatorChain, address: string) => {
    const id = people.get(`${chain}:${address}`);
    return id ? (userBy.get(id.toString()) ?? null) : null;
  };
  const notes = await CreatorPayment.find({ txHash: { $in: recentRows.map((r) => r.txHash) }, status: "confirmed" }).select("txHash note").lean();
  const noteBy = new Map(notes.map((n) => [n.txHash!, n.note ?? null]));

  const [paid, cursors] = await Promise.all([PaidPost.find({ creatorUserId: me }).sort({ createdAt: -1 }).limit(50), CreatorIndexCursor.find({}).lean()]);

  return {
    ok: true,
    dashboard: {
      earnings: [...earn.values()].map((r) => ({
        chain: r.chain,
        chainLabel: CHAIN_LABELS[r.chain],
        asset: r.asset,
        assetLabel: assetLabel(r.chain, r.asset),
        total: r.total.toString(),
        totalText: `${formatUnitsDown(r.total, r.asset)} ${assetLabel(r.chain, r.asset)}`,
        tips: r.tips,
        sales: r.sales,
      })),
      supporters: top.map((t) => {
        const u = personAt(t.chain, t.address);
        return {
          address: t.address,
          chain: t.chain,
          user: u ? { userId: u._id.toString(), name: u.name, username: u.username, avatarUrl: u.avatarUrl ?? null } : null,
          count: t.count,
          totals: [...t.totals.entries()].map(([asset, v]) => ({ asset, text: `${formatUnitsDown(v, asset)} ${assetLabel(t.chain, asset)}` })),
        };
      }),
      recent: recentRows.map((r) => {
        const u = r.payer ? personAt(r.chain, r.payer) : null;
        return {
          kind: r.name === "TipSent" ? ("tip" as const) : ("sale" as const),
          chain: r.chain,
          asset: r.asset!,
          amountText: `${formatUnitsDown(BigInt(r.amount!), r.asset!)} ${assetLabel(r.chain, r.asset!)}`,
          from: { address: r.payer ? short(r.payer) : "", name: u?.name ?? null, username: u?.username ?? null },
          note: noteBy.get(r.txHash) ?? null,
          at: r.at.toISOString(),
          explorerUrl: txExplorerUrl(r.chain, r.txHash),
        };
      }),
      paidPosts: paid.map((p) => ({ ...toPaidView(p, me, true), sales: p.sales })),
      sync: (["solana", "sepolia"] as CreatorChain[]).map((chain) => {
        const c = cursors.find((x) => x.chain === chain);
        return { chain, lastRunAt: c?.lastRunAt?.toISOString() ?? null, ok: !c?.lastError };
      }),
      addresses: mine,
    },
  };
}
