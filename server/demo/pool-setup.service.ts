import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { DemoSlot, type IDemoSlot } from "@/models/demo/DemoSlot";
import { Community, CommunityMember, CommunityPost } from "@/models/Community";
import { walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import { buildNameMessage, type NameIntent } from "@/lib/beryva/names/tx";
import { encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { signName, signSend } from "@/lib/beryva/keys/sign";
import { quoteSend } from "@/server/beryva/send/quote";
import { broadcastRaw } from "@/server/beryva/send/broadcast";
import { sendChains } from "@/server/beryva/send/chains";
import { DEMO_BANK_SLOT, DEMO_CAST_SLOT_BASE } from "@/server/demo/config";
import { slotEntropy } from "@/server/demo/keys";
import { ensureSlotRecords } from "@/server/demo/pool.service";
import { CAST, ensureCast, type CastKey } from "@/server/demo/cast";
import { castActor, castSlot } from "@/server/demo/cast-actions.service";
import { signDraftWithSlot } from "@/server/demo/signer.service";

/**
 * Phase DEMO: the owner's one-off setup of the demo pool, run from their
 * own machine against the production database (npm run demo:pool,
 * docs/demo.md). Every step is safe to run again: it only does what's
 * missing.
 *
 * 1. init: the pool's records (bank, visitors, cast) and the demo cast.
 * 2. fund: tops every slot up from the bank wallet (the owner fills the
 *    bank from the faucets: Sepolia ETH, Circle's test USDC, devnet SOL).
 * 3. names: each visitor wallet claims a .korra name on devnet and makes
 *    it its primary name, so a visitor's profile shows a verified name.
 * 4. paid-post: Tolu's photo becomes a real paid post on Solana devnet
 *    (encrypted on IPFS), with real tips on it from Kemi and Ada.
 * 5. ready: visitor slots with a name and enough coins are lent out.
 *
 * Test networks only. The bank and every slot hold test coins and nothing else.
 */
export const DEMO_TARGETS: Record<"visitor" | "cast", Partial<Record<WalletAssetKey, bigint>>> = {
  visitor: { ETH: 2_000_000_000_000_000n, USDC: 1_000_000n, SOL: 50_000_000n },
  // The cast tips every new visitor 0.001 SOL and pays fees.
  cast: { ETH: 1_000_000_000_000_000n, SOL: 300_000_000n },
};
/** A visitor slot is lent out only with at least this much (and a name). */
export const READY_MIN: Partial<Record<WalletAssetKey, bigint>> = { SOL: 10_000_000n, ETH: 300_000_000_000_000n };

type Log = (line: string) => void;

function addressFor(slot: Pick<IDemoSlot, "addresses">, asset: WalletAssetKey): string {
  return asset === "SOL" ? slot.addresses.sol : asset === "BTC" ? slot.addresses.btc : slot.addresses.evm;
}

export async function initPool(visitors: number, log: Log = () => {}): Promise<IDemoSlot[]> {
  if (!Number.isInteger(visitors) || visitors < 1 || visitors > 200) throw new Error("Pick between 1 and 200 visitor wallets.");
  const indexes = [DEMO_BANK_SLOT, ...Array.from({ length: visitors }, (_, i) => i + 1), ...CAST.map((c) => c.slot)];
  const slots = await ensureSlotRecords(indexes);
  await ensureCast();
  log(`${slots.length} pool records. Bank wallet: Sepolia ${slots[0]!.addresses.evm}, Solana devnet ${slots[0]!.addresses.sol}`);
  return slots;
}

export async function balancesOf(slot: Pick<IDemoSlot, "addresses">): Promise<Record<"ETH" | "USDC" | "SOL", bigint | null>> {
  const chains = sendChains();
  const safe = async (fn: () => Promise<bigint>) => fn().catch(() => null);
  const [ETH, USDC, SOL] = await Promise.all([
    safe(() => chains.evm.nativeBalance(slot.addresses.evm)),
    safe(() => chains.evm.tokenBalance(walletAsset("USDC")!.tokenAddress!, slot.addresses.evm)),
    safe(() => chains.sol.balance(slot.addresses.sol)),
  ]);
  return { ETH, USDC, SOL };
}

async function waitFor(check: () => Promise<boolean>, seconds = 120): Promise<boolean> {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

/** A plain transfer from one pool slot, signed here with the same read-back checks as the key worker, and waited for. */
export async function transferFromSlot(fromIndex: number, asset: "ETH" | "USDC" | "SOL", to: string, amount: bigint): Promise<string> {
  await connectToDatabase();
  const from = await DemoSlot.findOne({ index: fromIndex }).lean();
  if (!from) throw new Error(`No pool slot ${fromIndex}.`);
  const quote = await quoteSend({ userId: new Types.ObjectId(), asset, from: addressFor(from, asset), to, amount, build: true });
  if (!quote.ok) throw new Error(quote.message);
  const { payload, intentHash } = quote.unsigned!;
  const entropy = slotEntropy(fromIndex);
  let signed: string;
  try {
    signed = signSend(entropy, { asset, payload, intentHash, expect: { to, amount: quote.amount.toString() } }).signed;
  } finally {
    entropy.fill(0);
  }
  const network = asset === "SOL" ? "solana-devnet" : "sepolia";
  await broadcastRaw(network, signed);
  const chains = sendChains();
  if (asset === "SOL") {
    // The signature is the transaction's id.
    const { getBase58Decoder } = await import("@solana/kit");
    const wire = Buffer.from(signed, "base64");
    const sig = getBase58Decoder().decode(wire.subarray(1, 65));
    await waitFor(async () => {
      const s = await chains.sol.status(sig);
      return Boolean(s && !s.failed && s.level !== "processed");
    });
    return sig;
  }
  const { keccak256 } = await import("viem");
  const hash = keccak256(signed as `0x${string}`);
  await waitFor(async () => Boolean(await chains.evm.receipt(hash)));
  return hash;
}

/** Tops every slot up to its target from the bank. Returns what it sent. */
export async function fundPool(log: Log = () => {}): Promise<string[]> {
  await connectToDatabase();
  const bank = await DemoSlot.findOne({ index: DEMO_BANK_SLOT }).lean();
  if (!bank) throw new Error("Run init first.");
  const slots = await DemoSlot.find({ kind: { $in: ["visitor", "cast"] } }).sort({ index: 1 }).lean();
  const done: string[] = [];
  for (const slot of slots) {
    const targets = DEMO_TARGETS[slot.kind === "cast" ? "cast" : "visitor"];
    const have = await balancesOf(slot);
    for (const asset of ["SOL", "ETH", "USDC"] as const) {
      const target = targets[asset];
      const now = have[asset];
      if (!target || now === null || now >= target) continue;
      const need = target - now;
      try {
        const hash = await transferFromSlot(DEMO_BANK_SLOT, asset, addressFor(slot, asset), need);
        const line = `slot ${slot.index}: +${need} ${asset} base units (${hash})`;
        log(line);
        done.push(line);
      } catch (err) {
        log(`slot ${slot.index}: couldn't send ${asset}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return done;
}

async function sendNameAction(slotIndex: number, intent: NameIntent): Promise<string> {
  const chains = sendChains();
  const message = await buildNameMessage(intent, await chains.sol.latestBlockhash());
  const entropy = slotEntropy(slotIndex);
  let signed: string;
  try {
    signed = (await signName(entropy, { asset: "SOL", payload: encodeSolMessage(message), intentHash: solIntentHash(message), expect: { to: intent.owner, amount: "0", kind: "name", name: intent } })).signed;
  } finally {
    entropy.fill(0);
  }
  const sig = await chains.sol.broadcast(signed);
  const ok = await waitFor(async () => {
    const s = await chains.sol.status(sig);
    return Boolean(s && !s.failed && s.level !== "processed");
  });
  if (!ok) throw new Error(`${intent.action} for ${intent.name} didn't confirm in time (${sig}).`);
  return sig;
}

/** Each visitor wallet claims demo-<n> on devnet (or the next free variant) and makes it its primary name. */
export async function claimSlotNames(log: Log = () => {}): Promise<void> {
  await connectToDatabase();
  const { readName } = await import("@/server/beryva/names/names.service");
  const slots = await DemoSlot.find({ kind: "visitor" }).sort({ index: 1 });
  for (const slot of slots) {
    if (slot.name) continue;
    let chosen: string | null = null;
    for (const name of [`demo-${slot.index}`, `demo-${slot.index}-korra`, `bitkorra-demo-${slot.index}`]) {
      const held = await readName(name, { fresh: true });
      if (!held) {
        chosen = name;
        break;
      }
      if (held.owner === slot.addresses.sol) {
        slot.name = name;
        break;
      }
    }
    if (slot.name) {
      await slot.save();
      log(`slot ${slot.index}: already holds ${slot.name}`);
      continue;
    }
    if (!chosen) {
      log(`slot ${slot.index}: no free name, skipped`);
      continue;
    }
    try {
      await sendNameAction(slot.index, { action: "register", name: chosen, owner: slot.addresses.sol });
      await sendNameAction(slot.index, { action: "set_primary", name: chosen, owner: slot.addresses.sol });
      slot.name = chosen;
      await slot.save();
      log(`slot ${slot.index}: claimed ${chosen}`);
    } catch (err) {
      log(`slot ${slot.index}: couldn't claim ${chosen}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

const PAID_TEXT = "Sunset over the lagoon from the bridge. The full-size photo is a paid post: unlock it with test SOL.";

/**
 * Tolu's paid post: a photo drawn in code, uploaded to Cloudinary, turned
 * into a paid post for 0.001 SOL on Solana devnet (encrypted on IPFS by the
 * normal paid-post service), then tipped by Kemi and Ada. Each visitor's
 * community shows a copy of the post that points at this one paid post.
 */
export async function setupPaidPost(log: Log = () => {}): Promise<void> {
  await connectToDatabase();
  const cast = await ensureCast();
  const toluSlot = await DemoSlot.findOne({ index: castSlot("tolu") });
  if (!toluSlot) throw new Error("Run init first.");
  if (toluSlot.paidPost) {
    log("The paid post is already set up.");
    return;
  }
  const { uploadImageBytes } = await import("@/server/services/media/cloudinary");
  const { sunsetPng } = await import("@/server/demo/demo-image");
  const photo = await uploadImageBytes(sunsetPng(), "beryl/demo");

  // A small community of Tolu's that holds the original post (visitors see it exists; joining needs a request).
  const communityId = new Types.ObjectId();
  await Community.create({
    _id: communityId,
    name: "Tolu's prints (demo)",
    nameLower: "tolu's prints (demo)",
    slug: `demo-cast-${communityId.toString()}`,
    description: "Where the demo cast's paid posts live.",
    topic: "design",
    joinType: "request",
    ownerId: cast.tolu,
    memberCount: 3,
    postCount: 1,
  });
  await CommunityMember.insertMany(
    [cast.tolu, cast.kemi, cast.ada].map((u) => ({ communityId, userId: u, role: u.equals(cast.tolu) ? "owner" : "member", status: "active", rulesAcceptedAt: new Date() }))
  );
  const post = await CommunityPost.create({ communityId, authorId: cast.tolu, kind: "post", text: PAID_TEXT, mediaKind: "photos", media: [photo], ipfs: null });

  const { makePaid } = await import("@/server/beryva/creator/paid-posts.service");
  const tolu = await castActor("tolu");
  const made = await makePaid(tolu, { postType: "community_post", postId: post._id.toString(), chain: "solana", asset: "SOL", price: "0.001", method: "beryva", idempotencyKey: `demo-paid-${post._id.toString()}` });
  if (!made.ok) throw new Error(made.message);
  if (made.step.sendId) {
    const sent = await signDraftWithSlot(tolu, castSlot("tolu"), made.step.sendId);
    if (!sent.ok) throw new Error(sent.message);
    await waitForSend(tolu, made.step.sendId);
  }
  toluSlot.paidPost = { postId: post._id, paidPostId: new Types.ObjectId(made.step.paidPost.paidPostId) };
  await toluSlot.save();
  log(`Paid post ${made.step.paidPost.paidPostId} registered on devnet.`);

  for (const key of ["kemi", "ada"] as CastKey[]) {
    try {
      await castTip(key, { type: "community_post", id: post._id.toString() }, `demo-seed-tip-${key}-${post._id.toString()}`);
      log(`${key} tipped the paid post.`);
    } catch (err) {
      log(`${key} couldn't tip: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function waitForSend(actor: Awaited<ReturnType<typeof castActor>>, sendId: string): Promise<void> {
  const { getSend } = await import("@/server/beryva/send/send.service");
  await waitFor(async () => {
    const s = await getSend(actor, sendId);
    return s.ok && (s.send.status === "confirmed" || s.send.status === "failed");
  }, 180);
}

async function castTip(key: CastKey, target: { type: "community_post" | "profile"; id: string }, idempotencyKey: string): Promise<void> {
  const { reviewPayment } = await import("@/server/beryva/creator/payments.service");
  const actor = await castActor(key);
  const review = await reviewPayment(actor, { kind: "tip", target, chain: "solana", asset: "SOL", amount: "0.001", method: "beryva", idempotencyKey });
  if (!review.ok) throw new Error(review.message);
  const step = review.payment.steps.find((s) => s.status === "draft");
  if (!step) return;
  const sent = await signDraftWithSlot(actor, castSlot(key), step.sendId);
  if (!sent.ok) throw new Error(sent.message);
  await waitForSend(actor, step.sendId);
}

/** Visitor slots with a name and enough coins are lent out; the rest wait. */
export async function markReady(log: Log = () => {}): Promise<number> {
  await connectToDatabase();
  const slots = await DemoSlot.find({ kind: "visitor" }).sort({ index: 1 });
  let ready = 0;
  for (const slot of slots) {
    const have = await balancesOf(slot);
    const enough = (Object.entries(READY_MIN) as [keyof typeof have, bigint][]).every(([asset, min]) => (have[asset] ?? 0n) >= min);
    const isReady = Boolean(slot.name) && enough;
    if (slot.ready !== isReady) {
      slot.ready = isReady;
      await slot.save();
    }
    if (isReady) ready++;
    log(`slot ${slot.index}: ${isReady ? "ready" : "not ready"} (name ${slot.name ?? "none"}, SOL ${have.SOL ?? "?"}, ETH ${have.ETH ?? "?"}, USDC ${have.USDC ?? "?"})`);
  }
  return ready;
}

export const CAST_SLOTS = CAST.map((c) => c.slot);
export { DEMO_CAST_SLOT_BASE };
