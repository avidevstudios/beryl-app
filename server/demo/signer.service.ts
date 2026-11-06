import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { rateLimiter } from "@/server/lib/rate-limit";
import { createApproval, failSend, loadOwnSend, prepareSend, submitSend, type SendFailure } from "@/server/beryva/send/send.service";
import type { SendView } from "@/server/beryva/send/views";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { getWallet } from "@/server/beryva/lock/lock.service";
import { signCreatorSol, signName, signSend, SignRefusedError, type SignRequest } from "@/lib/beryva/keys/sign";
import type { NameIntent } from "@/lib/beryva/names/tx";
import type { WalletAssetKey } from "@/lib/beryva/networks";
import { DEMO_ACTIONS_PER_ACCOUNT_PER_DAY, DEMO_ACTIONS_PER_DAY_TOTAL, DEMO_PER_ACTION, DEMO_RATE_LIMITS, DEMO_TEXT } from "@/server/demo/config";
import { demoSigningConfigured, slotEntropy } from "@/server/demo/keys";
import { slotOf } from "@/server/demo/pool.service";

/**
 * Phase DEMO: confirming a demo account's reviewed action. Real people
 * confirm on a key page: their lock opens the wallet in a worker in their
 * browser (docs/beryva-key-design.md). A demo account has no lock and no
 * keys of its own; its pool wallet's keys are on this server
 * (server/demo/keys.ts). So, for demo visitors only:
 *
 * 1. the action must be one the demo allows, for a tiny amount
 *    (DEMO_PER_ACTION), within the day's count for the account and for
 *    all demo accounts together;
 * 2. the server builds the fresh unsigned transaction (prepareSend), then
 *    signs it with the same read-back checks the key worker runs
 *    (lib/beryva/keys/sign.ts: exact recipient, amount and intent, from
 *    this wallet, or nothing is signed);
 * 3. it records an approval of method "demo" for that exact hash and hands
 *    the signed transaction to the normal submit (submitSend), which checks
 *    it again, uses the approval up once and relays it.
 *
 * Nothing here is reachable by a real account: it refuses anyone who isn't
 * a live demo visitor holding the pool wallet the send comes from.
 */
export type DemoConfirmFailure = SendFailure;

/** Which reviewed actions a demo account may sign, and the amount that counts against the cap. */
export function demoPolicy(send: Pick<IBeryvaSend, "kind" | "asset" | "amount" | "names" | "creator" | "naira">): { ok: true; asset: WalletAssetKey; amount: bigint } | { ok: false; message: string } {
  if (send.naira) return { ok: false, message: DEMO_TEXT.notInDemo };
  if (send.kind === "p2p") return { ok: false, message: DEMO_TEXT.notInDemo };
  if (send.kind === "name") {
    // Changing records or the primary name is fine; claiming more names, giving the pool's name away or releasing it isn't.
    const action = send.names?.action;
    if (action !== "update_records" && action !== "set_primary" && action !== "clear_primary") return { ok: false, message: "In the demo you can change your name's records and your primary name. Claiming, sending and releasing names need your own account." };
    return { ok: true, asset: "SOL", amount: 0n };
  }
  if (send.kind === "creator") {
    const action = send.creator?.action;
    if (action !== "tip" && action !== "buy" && action !== "approve") return { ok: false, message: DEMO_TEXT.notInDemo };
  }
  const amount = BigInt(send.amount);
  const cap = DEMO_PER_ACTION[send.asset];
  if (cap === 0n || amount > cap) return { ok: false, message: DEMO_TEXT.limitAction(send.asset) };
  return { ok: true, asset: send.asset, amount };
}

function nameIntent(n: NonNullable<IBeryvaSend["names"]>): NameIntent {
  return { action: n.action, name: n.name, owner: n.owner, newOwner: n.newOwner ?? null, records: n.records ?? null, withPrimary: Boolean(n.withPrimary) };
}

/** The same "what the person reviewed" the confirm key page hands the key worker (components/beryva/keys/send-confirm.tsx). */
function expectFor(view: SendView): SignRequest["expect"] {
  if (view.kind === "transfer") return { to: view.to, amount: view.amount };
  if (view.kind === "name" && view.names) return { to: view.to, amount: "0", kind: "name", name: nameIntent(view.names) };
  if (view.kind === "creator" && view.creator) {
    const creator = view.creator.chain === "solana" ? { chain: "solana" as const, intent: view.creator.intent as never } : { chain: "sepolia" as const, intent: view.creator.intent as never };
    return { to: view.to, amount: view.amount, kind: "creator", creator };
  }
  return { to: view.to, amount: view.amount, kind: view.kind as "approve" | "swap", minOut: view.swap?.minOut };
}

async function sign(slot: number, view: SendView, payload: string, intentHash: string): Promise<string> {
  const req: SignRequest = { asset: view.asset, payload, intentHash, expect: expectFor(view) };
  const entropy = slotEntropy(slot);
  try {
    if (req.expect.kind === "name") return (await signName(entropy, req)).signed;
    if (req.expect.kind === "creator" && req.asset === "SOL") return (await signCreatorSol(entropy, req)).signed;
    return signSend(entropy, req).signed;
  } finally {
    entropy.fill(0);
  }
}

export async function demoConfirmSend(actor: KeyActor, sendId: string, now = new Date()): Promise<{ ok: true; send: SendView } | DemoConfirmFailure> {
  await connectToDatabase();
  const user = await User.findById(actor.userId).select("demo").lean();
  if (user?.demo?.role !== "visitor" || !user.demo.expiresAt || user.demo.expiresAt <= now) return failSend("not_found");
  if (!demoSigningConfigured()) return failSend("chain_unavailable", "The demo wallet can't sign on this server yet.");

  const limit = await rateLimiter.consume(`demo-confirm:${actor.userId}`, DEMO_RATE_LIMITS.confirm.limit, DEMO_RATE_LIMITS.confirm.windowSeconds);
  if (!limit.allowed) return failSend("rate_limited", undefined, { resetAt: limit.resetAt });

  const [slot, wallet, send] = await Promise.all([slotOf(actor.userId), getWallet(actor.userId), loadOwnSend(actor.userId, sendId)]);
  if (!slot || !wallet || wallet.addresses.evm !== slot.addresses.evm || wallet.addresses.sol !== slot.addresses.sol) return failSend("no_wallet", DEMO_TEXT.noWallet);
  if (!send || send.source !== "beryva") return failSend("not_found");
  // Already sent (a double click): the normal submit answers with that send.
  if (send.status !== "draft") return submitSend(actor, sendId, "");

  const policy = demoPolicy(send);
  if (!policy.ok) return failSend("limit_per_send", policy.message);

  // The day's counts: this account, then every demo account together.
  const day = 24 * 60 * 60;
  const mine = await rateLimiter.consume(`demo-money:${actor.userId}`, DEMO_ACTIONS_PER_ACCOUNT_PER_DAY, day);
  if (!mine.allowed) return failSend("limit_daily", DEMO_TEXT.limitDay);
  const all = await rateLimiter.consume("demo-money:all", DEMO_ACTIONS_PER_DAY_TOTAL, day);
  if (!all.allowed) return failSend("limit_daily", DEMO_TEXT.limitTotal);

  return signDraftWithSlot(actor, slot.index, sendId, (view) => {
    // prepareSend may rebuild a send with its final amount: check the cap on what will really be signed.
    const final = demoPolicy({ kind: view.kind, asset: view.asset, amount: view.amount, names: send.names, creator: send.creator, naira: send.naira });
    return final.ok ? null : final.message;
  });
}

/**
 * Prepares, signs (for this pool slot, with the key worker's read-back
 * checks), approves and submits one reviewed draft. Callers decide who may
 * do this: a demo visitor through demoConfirmSend (with its caps), or the
 * demo cast and the owner's pool setup (server/demo/cast-actions.service.ts,
 * server/demo/pool-setup.service.ts). Never reachable for a real account:
 * the slot's keys only sign for a send from that slot's own address.
 */
export async function signDraftWithSlot(
  actor: KeyActor,
  slotIndex: number,
  sendId: string,
  check?: (view: SendView) => string | null
): Promise<{ ok: true; send: SendView } | DemoConfirmFailure> {
  const prepared = await prepareSend(actor, sendId);
  if (!prepared.ok) return prepared;
  const { send: view, unsigned } = prepared.prepared;
  const refused = check?.(view);
  if (refused) return failSend("limit_per_send", refused);

  let signed: string;
  try {
    signed = await sign(slotIndex, view, unsigned.payload, unsigned.intentHash);
  } catch (err) {
    if (err instanceof SignRefusedError) return failSend("tx_changed", err.message);
    throw err;
  }
  await createApproval(actor, { sendId: new Types.ObjectId(sendId), intentHash: unsigned.intentHash, method: "demo" });
  return submitSend(actor, sendId, signed);
}
