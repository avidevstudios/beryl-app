import { connectToDatabase } from "@/lib/mongodb";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { PaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorIndexCursor } from "@/models/beryva/creator/CreatorChainEvent";
import { need, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { addressExplorerUrl, SEPOLIA_CREATOR_CONTRACTS, TIPS_PROGRAM_ID, txExplorerUrl } from "@/lib/beryva/creator/config";

/**
 * Phase W-2: tips, paid-post purchases and paid posts in the admin console,
 * read only. The money moves wallet to wallet on chain, so there's nothing
 * to reverse here; the "Tips and paid posts" kill switch pauses new ones.
 * Notes are shown (they're Beryl's records); keys and transactions never are.
 */
export interface AdminCreatorPaymentRow {
  paymentId: string;
  kind: "tip" | "purchase";
  status: string;
  payer: PersonRef | null;
  creator: PersonRef | null;
  amount: string;
  chain: "solana" | "sepolia";
  method: "beryva" | "external";
  note: string | null;
  failureReason: string | null;
  explorerUrl: string | null;
  createdAt: string;
}

export interface AdminPaidPostRow {
  paidPostId: string;
  creator: PersonRef | null;
  postType: string;
  postId: string;
  price: string;
  chain: "solana" | "sepolia";
  status: string;
  open: boolean;
  sales: number;
  files: number;
  createdAt: string;
}

export interface AdminCreatorView {
  contracts: { label: string; url: string }[];
  payments: AdminCreatorPaymentRow[];
  paidPosts: AdminPaidPostRow[];
  index: { chain: string; lastRunAt: string | null; lastError: string | null }[];
}

export async function adminCreatorView(actor: AdminActor, input: { status?: string }): Promise<({ ok: true } & AdminCreatorView) | AdminFailure> {
  const denied = await need(actor, "money.view", "view_creator");
  if (denied) return denied;
  await connectToDatabase();
  const status = ["draft", "pending", "confirmed", "failed", "cancelled"].includes(input.status ?? "") ? input.status : undefined;
  const [payments, paid, cursors] = await Promise.all([
    CreatorPayment.find(status ? { status } : {}).sort({ createdAt: -1 }).limit(200).lean(),
    PaidPost.find({}).sort({ createdAt: -1 }).limit(200).lean(),
    CreatorIndexCursor.find({}).lean(),
  ]);
  const people = await peopleById([...payments.flatMap((p) => [p.payerUserId, p.creatorUserId]), ...paid.map((p) => p.creatorUserId)]);
  return {
    ok: true,
    contracts: [
      { label: "Beryl Tips (Solana devnet)", url: addressExplorerUrl("solana", TIPS_PROGRAM_ID) },
      { label: "BerylTips (Sepolia)", url: addressExplorerUrl("sepolia", SEPOLIA_CREATOR_CONTRACTS.tips) },
      { label: "BerylPaidPosts (Sepolia)", url: addressExplorerUrl("sepolia", SEPOLIA_CREATOR_CONTRACTS.paidPosts) },
    ],
    payments: payments.map((p) => ({
      paymentId: p._id.toString(),
      kind: p.kind,
      status: p.status,
      payer: people.get(p.payerUserId.toString()) ?? null,
      creator: people.get(p.creatorUserId.toString()) ?? null,
      amount: `${formatUnitsDown(BigInt(p.amount), p.asset)} ${p.asset}`,
      chain: p.chain,
      method: p.method,
      note: p.note ?? null,
      failureReason: p.failureReason ?? null,
      explorerUrl: p.txHash ? txExplorerUrl(p.chain, p.txHash) : null,
      createdAt: p.createdAt.toISOString(),
    })),
    paidPosts: paid.map((p) => ({
      paidPostId: p._id.toString(),
      creator: people.get(p.creatorUserId.toString()) ?? null,
      postType: p.postType,
      postId: p.postId.toString(),
      price: `${formatUnitsDown(BigInt(p.price), p.asset)} ${p.asset}`,
      chain: p.chain,
      status: p.status,
      open: p.open,
      sales: p.sales,
      files: p.media.length,
      createdAt: p.createdAt.toISOString(),
    })),
    index: cursors.map((c) => ({ chain: c.chain, lastRunAt: c.lastRunAt?.toISOString() ?? null, lastError: c.lastError ?? null })),
  };
}
