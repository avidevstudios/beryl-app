import { Types } from "mongoose";
import type { INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { personViews, fmtAsset, type PersonView } from "@/server/beryva/send/views";
import { isBlockedEitherWay } from "@/server/beryva/send/recipients";
import { formatNaira } from "@/lib/beryva/naira/money";
import { WALLET_NETWORKS, walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-7: what the naira screens, receipts and the shared history show
 * of an operation, from the viewer's side (an internal transfer is "out"
 * for the sender and "in" for the recipient).
 */
export type NairaStatusView = "draft" | "processing" | "completed" | "failed" | "cancelled";

export interface NairaOpView {
  opId: string;
  kind: INairaOperation["kind"];
  direction: "in" | "out";
  status: NairaStatusView;
  title: string;
  amount: number;
  amountFormatted: string;
  fee: number;
  feeFormatted: string;
  /** Out: amount plus fee. In: what arrived. */
  total: number;
  totalFormatted: string;
  counterparty: PersonView | null;
  bank: { bankName: string; accountNumber: string; accountName: string; ownName: boolean } | null;
  deposit: { senderName: string | null } | null;
  trade: {
    side: "buy" | "sell";
    asset: "USDC" | "BTC";
    cryptoAmount: string;
    cryptoFormatted: string;
    rateFormatted: string;
    quoteExpiresAt: string;
    toAddress: string;
    sendId: string | null;
    transferId: string | null;
    hash: string | null;
    explorerUrl: string | null;
    network: string;
  } | null;
  note: string | null;
  failure: string | null;
  provider: string;
  reference: string;
  intentHash: string | null;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
}

export const NAIRA_FAILURE_TEXT: Record<string, string> = {
  insufficient: "Your naira balance wasn't enough when it was confirmed. Nothing moved.",
  limit_per_transfer: "It was over your per-transfer limit, so nothing moved.",
  limit_daily: "It would have gone over your daily limit, so nothing moved.",
  limit_balance: "The recipient's balance can't hold that much at their tier, so nothing moved.",
  velocity: "Too many naira movements in a short time, so nothing moved.",
  new_device: "This device signed in too recently for this amount, so nothing moved.",
  trade_limit: "It was over your per-order limit, so nothing moved.",
  trade_daily: "It would have gone over your daily buy and sell limit, so nothing moved.",
  tier_required: "Your verification tier doesn't allow this yet, so nothing moved.",
  quote_expired: "The quote expired before it was confirmed. Nothing moved. Get a new quote.",
  bank_failed: "The bank didn't accept it. The money and the fee are back in your naira balance.",
  reversed: "The bank sent it back. The money and the fee are back in your naira balance.",
  not_found: "It never reached the bank partner. The money and the fee are back in your naira balance.",
  delivery_failed: "The crypto couldn't be delivered on its test network. Your naira and the fee are back in your balance.",
  treasury_low: "BitKorra's test treasury didn't have enough to deliver it. Your naira and the fee are back in your balance.",
  send_failed: "Your crypto send to BitKorra didn't go through, so no naira was credited.",
  send_cancelled: "The crypto send wasn't confirmed in time, so nothing was sold.",
};

export function nairaFailureText(code: string | null | undefined): string | null {
  if (!code) return null;
  return NAIRA_FAILURE_TEXT[code] ?? "It didn't go through. Nothing moved.";
}

function statusOf(op: INairaOperation): NairaStatusView {
  if (op.status === "confirming") return "processing";
  return op.status;
}

function titleOf(op: INairaOperation, direction: "in" | "out", counterparty: PersonView | null): string {
  switch (op.kind) {
    case "deposit":
      return op.deposit?.senderName ? `From ${op.deposit.senderName}` : "Bank deposit";
    case "transfer":
      return direction === "in" ? `From ${counterparty?.name ?? "a BitKorra user"}` : `To ${counterparty?.name ?? "a BitKorra user"}`;
    case "payout":
      return `To ${op.bank?.accountName ?? "a bank account"}`;
    case "buy":
      return `Bought ${op.trade?.asset ?? "crypto"}`;
    case "sell":
      return `Sold ${op.trade?.asset ?? "crypto"}`;
  }
}

export async function toNairaViews(viewer: Types.ObjectId, ops: INairaOperation[]): Promise<NairaOpView[]> {
  const otherIds = Array.from(
    new Set(
      ops
        .map((op) => (op.userId.equals(viewer) ? op.counterpartyUserId : op.userId))
        .filter((x): x is Types.ObjectId => Boolean(x))
        .map((x) => x.toString())
    )
  ).map((id) => new Types.ObjectId(id));
  const people = await personViews(otherIds);
  const blocked = new Set<string>();
  for (const id of otherIds) if (await isBlockedEitherWay(viewer, id)) blocked.add(id.toString());

  const sendIds = ops.map((op) => op.trade?.sendId).filter((x): x is Types.ObjectId => Boolean(x));
  const [sends, transfers] = sendIds.length
    ? await Promise.all([
        BeryvaSend.find({ _id: { $in: sendIds } }).select("hash network").lean(),
        BeryvaTransfer.find({ sendId: { $in: sendIds }, userId: viewer }).select("_id sendId").lean(),
      ])
    : [[], []];

  return ops.map((op) => {
    const mine = op.userId.equals(viewer);
    const direction: "in" | "out" = op.kind === "deposit" || op.kind === "sell" || !mine ? "in" : "out";
    const otherId = (mine ? op.counterpartyUserId : op.userId)?.toString() ?? null;
    const counterparty = otherId && !blocked.has(otherId) ? (people.get(otherId) ?? null) : null;
    const total = direction === "out" ? op.amount + op.fee : op.amount;
    const t = op.trade;
    const send = t?.sendId ? sends.find((s) => s._id.equals(t.sendId!)) : undefined;
    const transfer = t?.sendId ? transfers.find((r) => r.sendId?.equals(t.sendId!)) : undefined;
    const net = t ? WALLET_NETWORKS[walletAsset(t.asset)!.network] : null;
    return {
      opId: op._id.toString(),
      kind: op.kind,
      direction,
      status: statusOf(op),
      title: titleOf(op, direction, counterparty),
      amount: op.amount,
      amountFormatted: formatNaira(op.amount),
      fee: mine ? op.fee : 0,
      feeFormatted: formatNaira(mine ? op.fee : 0),
      total,
      totalFormatted: formatNaira(total),
      counterparty,
      bank: mine && op.bank ? { bankName: op.bank.bankName, accountNumber: op.bank.accountNumber, accountName: op.bank.accountName, ownName: op.bank.ownName } : null,
      deposit: op.deposit ? { senderName: op.deposit.senderName ?? null } : null,
      trade:
        t && net
          ? {
              side: t.side,
              asset: t.asset,
              cryptoAmount: t.cryptoAmount,
              cryptoFormatted: fmtAsset(t.asset, t.cryptoAmount, 8),
              rateFormatted: `${formatNaira(t.rate)} per ${t.asset}`,
              quoteExpiresAt: t.quoteExpiresAt.toISOString(),
              toAddress: t.toAddress,
              sendId: t.sendId?.toString() ?? null,
              transferId: transfer?._id.toString() ?? null,
              hash: send?.hash ?? null,
              explorerUrl: send?.hash ? net.explorerTxUrl(send.hash) : null,
              network: net.name,
            }
          : null,
      note: op.note ?? null,
      failure: op.status === "failed" ? nairaFailureText(op.failureReason) : null,
      provider: op.provider,
      reference: op._id.toString(),
      intentHash: mine && op.status === "draft" ? (op.intentHash ?? null) : null,
      createdAt: op.createdAt.toISOString(),
      completedAt: op.completedAt ? op.completedAt.toISOString() : null,
      expiresAt: op.status === "draft" && op.expiresAt ? op.expiresAt.toISOString() : null,
    };
  });
}

export async function toNairaView(viewer: Types.ObjectId, op: INairaOperation): Promise<NairaOpView> {
  const [view] = await toNairaViews(viewer, [op]);
  return view!;
}
