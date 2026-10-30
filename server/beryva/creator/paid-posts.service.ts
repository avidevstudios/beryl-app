import { Types } from "mongoose";
import { getAddress, type Hex } from "viem";
import { isAddress as isSolAddress } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { ChannelVideo, type IChannelVideo } from "@/models/ChannelVideo";
import { CommunityPost, type ICommunityPost } from "@/models/Community";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { PaidPost, type IPaidMedia, type IPaidPost } from "@/models/beryva/creator/PaidPost";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, type KeyActor } from "@/server/beryva/lock/lock.service";
import { moneyBlock } from "@/server/beryva/controls";
import { sendChains } from "@/server/beryva/send/chains";
import { destroyResource, uploadBlurredPreview } from "@/server/services/media/cloudinary";
import { fetchMediaBytes, mimeFromUrl, unpinPost } from "@/server/services/ipfs/ipfs.service";
import { ipfsPinner } from "@/server/services/ipfs/pinner";
import { encryptMedia } from "@/server/services/ipfs/content-crypto";
import { creatorChain } from "@/server/beryva/creator/chain";
import { addressesOf } from "@/server/beryva/creator/people";
import { SOL_CREATOR_FEE } from "@/server/beryva/creator/build";
import { toPaidView, type PaidPostView } from "@/server/beryva/creator/post-views";
import { auditCreator, creatorLimited, fail, fromChain, isFailure, oid, type CreatorFailure } from "@/server/beryva/creator/common";
import { CHAIN_ASSETS, PAID_MEDIA_MAX_BYTES, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import { checkCreatorAmount } from "@/lib/beryva/creator/amounts";
import { hex32, paidPostId as paidIdHash, type PaidPostType } from "@/lib/beryva/creator/reference";
import { buildTipsMessage, decodePostAccount, eventsFromLogs, postPda, type TipsIntent } from "@/lib/beryva/creator/solana";
import { buildCreatorCall, currencyOf, decodeCreatorLog, evmPostKey, postsContract, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import { encodeSolMessage } from "@/lib/beryva/tx/sol";
import { DRAFT_TTL_MINUTES } from "@/lib/beryva/send-config";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase W-2: turning a Channels or Community post into a paid post, and
 * changing its price or closing sales.
 *
 * Making it paid (makePaid), in this order, so the full media is never
 * public once it's paid and never lost:
 *   1. each file is read from Cloudinary, encrypted (content-crypto.ts) and
 *      pinned to IPFS as ciphertext;
 *   2. a blurred preview is made on Cloudinary;
 *   3. only then: the post points at the paid post, its public IPFS copy is
 *      unpinned and the original Cloudinary files are deleted;
 *   4. the creator registers the price on chain from their own wallet (the
 *      Beryva wallet with the lock, or Phantom / MetaMask). That wallet is
 *      where buyers' money goes. Until the chain has it, nobody can buy.
 * If the post was public before, copies people already saved, or IPFS
 * copies others pinned, can't be taken back; the screen says so.
 *
 * Price and sales changes are on-chain transactions from the same wallet.
 * Beryl's record follows the chain's events.
 */
export interface MakePaidInput {
  postType: PaidPostType;
  postId: string;
  chain: CreatorChain;
  asset: CreatorAsset;
  price: string;
  method: "beryva" | "external";
  wallet?: string;
  idempotencyKey: string;
}

export interface PaidStep {
  paidPost: PaidPostView;
  /** The Beryva wallet: the step to confirm on the key page. */
  sendId: string | null;
  /** An outside wallet: what it must send. */
  external: { solMessage?: string; evmCall?: { to: string; data: string; value: string } } | null;
}

async function loadOwnPost(userId: Types.ObjectId, type: PaidPostType, id: string): Promise<IChannelVideo | ICommunityPost | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  await connectToDatabase();
  if (type === "channel_post") return ChannelVideo.findOne({ _id: oid(id), authorId: userId });
  const p = await CommunityPost.findOne({ _id: oid(id), authorId: userId });
  return p && !p.deletedAt && p.kind === "post" ? p : null;
}

interface SourceFile {
  url: string;
  publicId: string;
  resourceType: "image" | "video";
  kind: "photo" | "video";
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
}

function filesOf(type: PaidPostType, post: IChannelVideo | ICommunityPost): SourceFile[] {
  if (type === "channel_post") {
    const p = post as IChannelVideo;
    if (p.kind === "photos") return (p.photos ?? []).map((x) => ({ url: x.url, publicId: x.publicId, resourceType: "image", kind: "photo", width: x.width, height: x.height }));
    return p.media ? [{ url: p.media.url, publicId: p.media.publicId, resourceType: "video", kind: "video", width: p.media.width, height: p.media.height, durationSeconds: p.media.durationSeconds }] : [];
  }
  const p = post as ICommunityPost;
  const video = p.mediaKind === "video";
  return p.media.map((m) => ({ url: m.url, publicId: m.publicId, resourceType: video ? "video" : "image", kind: video ? "video" : "photo", width: m.width, height: m.height, durationSeconds: m.durationSeconds }));
}

/** The creator's signing wallet: the unlocked Beryva wallet, or one of their own outside wallets. */
async function creatorWallet(actor: KeyActor, chain: CreatorChain, method: "beryva" | "external", wallet?: string): Promise<string | CreatorFailure> {
  if (method === "beryva") {
    if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened", "Open your BitKorra wallet first.");
    const w = await getWallet(actor.userId);
    if (!w) return fail("no_wallet", "Create your BitKorra wallet first.");
    if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked", "BitKorra is locked. Unlock it to continue.");
    return chain === "solana" ? w.addresses.sol : getAddress(w.addresses.evm);
  }
  const a = (wallet ?? "").trim();
  const valid = chain === "solana" ? isSolAddress(a) : /^0x[0-9a-fA-F]{40}$/.test(a);
  if (!valid) return fail("bad_input", "Connect the wallet that will receive the money.");
  const n = chain === "solana" ? a : getAddress(a);
  const mine = await addressesOf(oid(actor.userId), chain);
  if (!mine.some((m) => m.address === n && m.source !== "beryva")) return fail("not_your_wallet", "Add this wallet to your account first, so BitKorra knows it's yours.");
  return n;
}

/** Steps 1 to 3: the media leaves public storage for encrypted IPFS. Returns the paid post, or a failure (nothing changed). */
async function lockMedia(paid: IPaidPost, type: PaidPostType, post: IChannelVideo | ICommunityPost): Promise<IPaidPost | CreatorFailure> {
  const pinner = ipfsPinner();
  if (!pinner) return fail("ipfs_unavailable", "Paid posts need IPFS storage, which isn't set up on this server yet.");
  const files = filesOf(type, post);
  const media: IPaidMedia[] = [];
  try {
    for (const [i, f] of files.entries()) {
      const plain = await fetchMediaBytes(f.url, PAID_MEDIA_MAX_BYTES);
      const sealed = encryptMedia(plain, paid._id.toString(), i);
      const pinned = await pinner.pin({ bytes: sealed.ciphertext, mime: "application/octet-stream", name: `beryl-paid-${paid._id.toString()}-${i}.enc` });
      media.push({ cid: pinned.cid, pinId: pinned.pinId, iv: sealed.iv, wrappedKey: sealed.wrappedKey, mime: mimeFromUrl(f.url), size: plain.length, kind: f.kind, width: f.width ?? null, height: f.height ?? null, durationSeconds: f.durationSeconds ?? null });
    }
  } catch (err) {
    for (const m of media) await pinner.unpin(m.pinId).catch(() => {});
    console.error("[creator] encrypting paid media failed", err);
    return fail("ipfs_unavailable", "Couldn't store the media on IPFS. Try again in a minute.");
  }
  let preview: { url: string; publicId: string };
  try {
    preview = await uploadBlurredPreview(files[0]!, `beryl/paid-previews/${paid.creatorUserId.toString()}`);
  } catch (err) {
    for (const m of media) await pinner.unpin(m.pinId).catch(() => {});
    console.error("[creator] making the paid preview failed", err);
    return fail("unavailable", "Couldn't make the preview. Try again in a minute.");
  }
  paid.media = media;
  paid.preview = preview;
  await paid.save();
  // Point the post at it first, so nothing can serve the originals any more.
  const Model = type === "channel_post" ? ChannelVideo : CommunityPost;
  const ipfsBefore = post.ipfs ?? null;
  await (Model as typeof ChannelVideo).updateOne({ _id: post._id }, { $set: { paidPostId: paid._id, ipfs: { status: "private", files: [], tries: 0, error: null } } });
  await unpinPost(type, post._id, ipfsBefore);
  await (Model as typeof ChannelVideo).updateOne({ _id: post._id }, { $set: { ipfs: { status: "private", files: [], tries: 0, error: null } } });
  for (const f of files) destroyResource(f.publicId, f.resourceType).catch(() => {});
  return paid;
}

function registerIntent(paid: IPaidPost): { chain: "solana"; intent: TipsIntent } | { chain: "sepolia"; intent: EvmCreatorIntent } {
  if (paid.chain === "solana") return { chain: "solana", intent: { action: "register", asset: paid.asset as "SOL" | "USDC", creator: paid.creatorAddress, postId: paid.onchainId, price: paid.price } };
  return { chain: "sepolia", intent: { action: "register", asset: paid.asset as "ETH" | "USDC", creator: paid.creatorAddress, postId: `0x${paid.onchainId}` as Hex, price: paid.price } };
}

/** A step for the creator's wallet: a Beryva send draft, or the transaction for an outside wallet. */
async function stepFor(
  userId: Types.ObjectId,
  paid: IPaidPost,
  intent: ReturnType<typeof registerIntent> | { chain: "solana"; intent: TipsIntent } | { chain: "sepolia"; intent: EvmCreatorIntent },
  method: "beryva" | "external",
  idempotencyKey: string
): Promise<{ sendId: string | null; external: PaidStep["external"] } | CreatorFailure> {
  const action = intent.intent.action as "register" | "set_price" | "set_open";
  if (method === "external") {
    const external = await fromChain(async () =>
      intent.chain === "solana"
        ? { solMessage: encodeSolMessage(await buildTipsMessage(intent.intent, await sendChains().sol.latestBlockhash())) }
        : (() => {
            const c = buildCreatorCall(intent.intent);
            return { evmCall: { to: c.to, data: c.data, value: c.value.toString() } };
          })()
    );
    if (isFailure(external)) return external;
    return { sendId: null, external };
  }
  const existing = await BeryvaSend.findOne({ userId, idempotencyKey });
  if (existing) return { sendId: existing._id.toString(), external: null };
  const send = await BeryvaSend.create({
    userId,
    idempotencyKey,
    kind: "creator",
    creator: { chain: paid.chain, action, intent: intent.intent, paymentId: null, paidPostId: paid._id },
    source: "beryva",
    asset: paid.chain === "solana" ? "SOL" : "ETH",
    network: paid.chain === "solana" ? "solana-devnet" : "sepolia",
    fromAddress: paid.creatorAddress,
    toAddress: paid.chain === "solana" ? paid.onchainKey : postsContract(),
    recipient: { via: "address", userId: null },
    amount: "0",
    max: false,
    fee: { estimated: SOL_CREATOR_FEE.toString(), max: SOL_CREATOR_FEE.toString(), speed: null, rate: null },
    unsigned: null,
    firstToAddress: false,
    status: "draft",
    confirmations: 0,
    chat: null,
    expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
  });
  if (action === "register") await PaidPost.updateOne({ _id: paid._id }, { $set: { registerSendId: send._id } });
  return { sendId: send._id.toString(), external: null };
}

export async function makePaid(actor: KeyActor, input: MakePaidInput): Promise<{ ok: true; step: PaidStep } | CreatorFailure> {
  const limited = await creatorLimited("paid", actor.userId);
  if (limited) return limited;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey ?? "")) return fail("bad_input", "That request isn't valid. Start again.");
  if (input.postType !== "channel_post" && input.postType !== "community_post") return fail("bad_input", "That request isn't valid.");
  if (!CHAIN_ASSETS[input.chain]?.includes(input.asset)) return fail("bad_input", "Pick a network and a coin.");
  const price = checkCreatorAmount(input.price ?? "", input.asset);
  if (!price.ok) return fail("bad_input", price.message);
  const me = oid(actor.userId);
  const blocked = await moneyBlock(me, "creator");
  if (blocked) return fail(blocked.code, blocked.message);
  const post = await loadOwnPost(me, input.postType, input.postId);
  if (!post) return fail("not_found", "That post isn't yours or isn't available.");
  if (post.paidPostId) {
    const existing = await PaidPost.findById(post.paidPostId);
    if (existing && existing.status !== "failed") return fail("already_paid", "This post is already a paid post.");
    if (existing) return retryRegistration(actor, existing, input.method, input.wallet, input.idempotencyKey);
  }
  if (filesOf(input.postType, post).length === 0) return fail("no_media", "Only posts with photos or a video can be paid posts.");
  const creatorAddress = await creatorWallet(actor, input.chain, input.method, input.wallet);
  if (isFailure(creatorAddress)) return creatorAddress;

  const idHex = hex32(paidIdHash(input.postType, input.postId)).slice(2);
  const onchainKey = input.chain === "solana" ? await postPda(creatorAddress, Uint8Array.from(Buffer.from(idHex, "hex"))) : evmPostKey(creatorAddress, `0x${idHex}`);
  const already = await fromChain(() => onChainPost(input.chain, onchainKey));
  if (isFailure(already)) return already;
  if (already && already.creator !== creatorAddress) return fail("bad_input", "This post is registered on chain by another wallet.");

  const paid = await PaidPost.create({
    postType: input.postType,
    postId: post._id,
    creatorUserId: me,
    chain: input.chain,
    asset: input.asset,
    price: already ? already.price.toString() : price.amount.toString(),
    open: already ? already.open : true,
    creatorAddress,
    onchainId: idHex,
    onchainKey,
    status: already ? "active" : "registering",
    media: [],
    preview: null,
  });
  const locked = await lockMedia(paid, input.postType, post);
  if (isFailure(locked)) {
    await PaidPost.deleteOne({ _id: paid._id });
    return locked;
  }
  await auditCreator({ userId: me, action: "creator_paid_post", context: actor.context, asset: input.asset, amount: paid.price, detail: `paid post ${paid._id} for ${input.postType} ${input.postId} on ${input.chain}` });
  if (already) return { ok: true, step: { paidPost: toPaidView(locked, me, true), sendId: null, external: null } };
  const step = await stepFor(me, locked, registerIntent(locked), input.method, `${input.idempotencyKey.slice(0, 56)}-reg`);
  if (isFailure(step)) return step;
  return { ok: true, step: { paidPost: toPaidView(locked, me, true), ...step } };
}

async function retryRegistration(actor: KeyActor, paid: IPaidPost, method: "beryva" | "external", wallet: string | undefined, idempotencyKey: string): Promise<{ ok: true; step: PaidStep } | CreatorFailure> {
  const signer = await creatorWallet(actor, paid.chain, method, wallet);
  if (isFailure(signer)) return signer;
  if (signer !== paid.creatorAddress) return fail("not_your_wallet", "Register it from the same wallet you chose before.");
  await PaidPost.updateOne({ _id: paid._id }, { $set: { status: "registering" } });
  paid.status = "registering";
  const step = await stepFor(oid(actor.userId), paid, registerIntent(paid), method, `${idempotencyKey.slice(0, 56)}-reg`);
  if (isFailure(step)) return step;
  return { ok: true, step: { paidPost: toPaidView(paid, oid(actor.userId), true), ...step } };
}

async function onChainPost(chain: CreatorChain, key: string): Promise<{ creator: string; price: bigint; open: boolean } | null> {
  if (chain === "solana") {
    const data = await creatorChain().sol.account(key);
    if (!data) return null;
    const p = decodePostAccount(data);
    return { creator: p.creator, price: p.price, open: p.open };
  }
  const p = await creatorChain().evm.post(key as Hex);
  return p ? { creator: getAddress(p.creator), price: p.price, open: p.open } : null;
}

/** A price change or closing / reopening sales, from the creator's wallet. */
export async function changePaid(
  actor: KeyActor,
  paidPostId: string,
  input: { price?: string; open?: boolean; method: "beryva" | "external"; wallet?: string; idempotencyKey: string }
): Promise<{ ok: true; step: PaidStep } | CreatorFailure> {
  const limited = await creatorLimited("paid", actor.userId);
  if (limited) return limited;
  if (!Types.ObjectId.isValid(paidPostId) || !/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey ?? "")) return fail("bad_input", "That request isn't valid.");
  await connectToDatabase();
  const me = oid(actor.userId);
  const paid = await PaidPost.findOne({ _id: oid(paidPostId), creatorUserId: me });
  if (!paid) return fail("not_found", "That paid post isn't yours.");
  if (paid.status !== "active") return fail("not_registered", "Finish registering it on chain first.");
  const blocked = await moneyBlock(me, "creator");
  if (blocked) return fail(blocked.code, blocked.message);
  const signer = await creatorWallet(actor, paid.chain, input.method, input.wallet);
  if (isFailure(signer)) return signer;
  if (signer !== paid.creatorAddress) return fail("not_your_wallet", "Use the wallet this post was registered with.");
  let intent: ReturnType<typeof registerIntent>;
  if (input.price !== undefined) {
    const price = checkCreatorAmount(input.price, paid.asset);
    if (!price.ok) return fail("bad_input", price.message);
    intent =
      paid.chain === "solana"
        ? { chain: "solana", intent: { action: "set_price", creator: paid.creatorAddress, post: paid.onchainKey, price: price.amount.toString() } }
        : { chain: "sepolia", intent: { action: "set_price", creator: paid.creatorAddress, key: paid.onchainKey as Hex, price: price.amount.toString() } };
  } else if (typeof input.open === "boolean") {
    intent =
      paid.chain === "solana"
        ? { chain: "solana", intent: { action: "set_open", creator: paid.creatorAddress, post: paid.onchainKey, open: input.open } }
        : { chain: "sepolia", intent: { action: "set_open", creator: paid.creatorAddress, key: paid.onchainKey as Hex, open: input.open } };
  } else {
    return fail("bad_input", "Change the price or open or close sales.");
  }
  const step = await stepFor(me, paid, intent, input.method, input.idempotencyKey);
  if (isFailure(step)) return step;
  return { ok: true, step: { paidPost: toPaidView(paid, me, true), ...step } };
}

/**
 * Reads the chain after a paid-post transaction (the Beryva step confirmed,
 * or an outside wallet reported its hash) and brings Beryl's record in line
 * with the program's events in it.
 */
export async function syncPaidPostTx(paid: IPaidPost, hash: string, context: BeryvaRequestContext | null): Promise<{ ok: true; found: boolean } | CreatorFailure> {
  const r = await fromChain(async () => {
    if (paid.chain === "solana") {
      const tx = await creatorChain().sol.transaction(hash);
      if (!tx || tx.failed) return { found: false, failed: Boolean(tx?.failed), events: [] as { name: string; price?: bigint; open?: boolean }[] };
      const events = eventsFromLogs(tx.logs)
        .filter((e) => ("post" in e ? e.post === paid.onchainKey : false))
        .filter((e) => e.name !== "PostRegistered" || (e.creator === paid.creatorAddress && e.postId === paid.onchainId))
        .map((e) => ({ name: e.name, price: e.name === "PostRegistered" ? e.price : e.name === "PriceChanged" ? e.newPrice : undefined, open: e.name === "SalesStatusChanged" ? e.open : undefined }));
      return { found: true, failed: false, events };
    }
    const rec = await creatorChain().evm.receiptLogs(hash);
    if (!rec || !rec.success) return { found: false, failed: Boolean(rec && !rec.success), events: [] as { name: string; price?: bigint; open?: boolean }[] };
    const events = rec.logs
      .map(decodeCreatorLog)
      .filter((e): e is NonNullable<typeof e> => Boolean(e) && "key" in e! && e!.key.toLowerCase() === paid.onchainKey.toLowerCase())
      .filter((e) => e.name !== "PostRegistered" || (e.creator === getAddress(paid.creatorAddress) && e.postId.toLowerCase() === `0x${paid.onchainId}` && e.currency === currencyOf(paid.asset as "ETH" | "USDC")))
      .map((e) => ({ name: e.name, price: e.name === "PostRegistered" ? e.price : e.name === "PriceChanged" ? e.newPrice : undefined, open: e.name === "SalesStatusChanged" ? e.open : undefined }));
    return { found: true, failed: false, events };
  });
  if (isFailure(r)) return r;
  if (r.failed && paid.status === "registering") {
    await PaidPost.updateOne({ _id: paid._id, status: "registering" }, { $set: { status: "failed" } });
    return { ok: true, found: false };
  }
  if (!r.found) return { ok: true, found: false };
  const set: Record<string, unknown> = {};
  for (const e of r.events) {
    if (e.name === "PostRegistered") Object.assign(set, { status: "active", price: e.price!.toString(), open: true, registerTx: hash });
    if (e.name === "PriceChanged") set.price = e.price!.toString();
    if (e.name === "SalesStatusChanged") set.open = e.open;
  }
  if (Object.keys(set).length === 0) return { ok: true, found: false };
  await PaidPost.updateOne({ _id: paid._id }, { $set: set });
  await auditCreator({ userId: paid.creatorUserId, action: "creator_paid_post_changed", context, asset: paid.asset, hash, detail: `paid post ${paid._id}: ${r.events.map((e) => e.name).join(", ")}` });
  return { ok: true, found: true };
}

/** An outside wallet sent a paid-post transaction: its hash. */
export async function paidPostTxSubmitted(actor: { userId: string; context: BeryvaRequestContext }, paidPostId: string, hash: string): Promise<{ ok: true; paidPost: PaidPostView; found: boolean } | CreatorFailure> {
  const limited = await creatorLimited("external", actor.userId);
  if (limited) return limited;
  if (!Types.ObjectId.isValid(paidPostId)) return fail("not_found", "That paid post isn't yours.");
  await connectToDatabase();
  const me = oid(actor.userId);
  const paid = await PaidPost.findOne({ _id: oid(paidPostId), creatorUserId: me });
  if (!paid) return fail("not_found", "That paid post isn't yours.");
  const h = hash.trim();
  if (paid.chain === "sepolia" ? !/^0x[0-9a-fA-F]{64}$/.test(h) : !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(h)) return fail("bad_hash", "That isn't a transaction hash.");
  const r = await syncPaidPostTx(paid, h, actor.context);
  if (isFailure(r)) return r;
  const fresh = (await PaidPost.findById(paid._id))!;
  return { ok: true, paidPost: toPaidView(fresh, me, true), found: r.found };
}

/** Phase W-2: a Beryva-wallet paid-post step reached the network's answer (called by the send tracker). */
export async function onPaidPostSendOutcome(send: IBeryvaSend): Promise<void> {
  const c = send.creator;
  if (!c?.paidPostId || c.paymentId) return;
  await connectToDatabase();
  const paid = await PaidPost.findById(c.paidPostId);
  if (!paid) return;
  if (send.status === "failed" && c.action === "register") {
    await PaidPost.updateOne({ _id: paid._id, status: "registering" }, { $set: { status: "failed" } });
    return;
  }
  if (send.status === "confirmed" && send.hash) await syncPaidPostTx(paid, send.hash, null);
}

/** The creator's own paid post, with a fresh look at the chain while it's registering. */
export async function getOwnPaidPost(userId: string, paidPostId: string): Promise<PaidPostView | null> {
  if (!Types.ObjectId.isValid(paidPostId)) return null;
  await connectToDatabase();
  const me = oid(userId);
  const paid = await PaidPost.findOne({ _id: oid(paidPostId), creatorUserId: me });
  if (!paid) return null;
  if (paid.status === "registering") {
    const on = await onChainPost(paid.chain, paid.onchainKey).catch(() => null);
    if (on && on.creator === paid.creatorAddress) {
      await PaidPost.updateOne({ _id: paid._id, status: "registering" }, { $set: { status: "active", price: on.price.toString(), open: on.open } });
      return toPaidView((await PaidPost.findById(paid._id))!, me, true);
    }
  }
  return toPaidView(paid, me, true);
}

/** The post is gone: its encrypted files are unpinned and the preview deleted. Buyers' records stay. Never throws. */
export async function releasePaidPost(paidPostId: Types.ObjectId): Promise<void> {
  try {
    await connectToDatabase();
    const paid = await PaidPost.findById(paidPostId);
    if (!paid) return;
    const pinner = ipfsPinner();
    const left: IPaidMedia[] = [];
    for (const m of paid.media) {
      try {
        if (!pinner) throw new Error("no pinner");
        await pinner.unpin(m.pinId);
      } catch {
        left.push(m);
      }
    }
    if (paid.preview) destroyResource(paid.preview.publicId, "image").catch(() => {});
    await PaidPost.updateOne({ _id: paid._id }, { $set: { media: left, preview: null } });
  } catch (err) {
    console.error("[creator] releasing a paid post failed", err);
  }
}
