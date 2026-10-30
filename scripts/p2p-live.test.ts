/**
 * Phase I-8: the P2P escrow live on Solana devnet and Sepolia, through the
 * app's own services. Run with `npm run p2p:devnet -- live` (never part of
 * `npm test`: vitest.config.ts leaves scripts/ out unless P2P_LIVE=1).
 *
 * It runs under vitest so it can use the test browser (the key worker's lock,
 * PIN and device keys) and an in-memory database: nothing is written to the
 * real one. The networks, the escrow program and contract, and the arbiter key
 * are real. Two throwaway accounts, made fresh each run: a Tier 2 seller and a
 * Tier 1 buyer, each with a new Beryva wallet, funded from the throwaway
 * deployers. On each chain:
 *
 *   1. happy path in USDC: funded, naira paid through the ledger, marked paid, released, rated
 *   2. timeout: funded in SOL / ETH, never paid; after the deadline the seller takes it back
 *   3. dispute: Solana for the buyer (naira paid, seller silent), Sepolia for the
 *      seller (bank transfer that never arrived); an admin decides, the arbiter key signs
 *
 * Prints every transaction link. Never prints a key. The throwaway wallets'
 * recovery entropy is written to a file in the OS temp folder (its path is
 * printed), so coins left in an escrow by a run that stops early can still be
 * taken back by hand.
 */
import { afterAll, beforeAll, describe, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import { ed25519 } from "@noble/curves/ed25519";
import { address, getAddressDecoder, AccountRole } from "@solana/kit";
import { createPublicClient, createWalletClient, erc20Abi, formatEther, http, parseEther, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { User } from "@/models/User";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { P2pOrder } from "@/models/beryva/p2p/P2pOrder";
import { prepareSend, submitSend } from "@/server/beryva/send/send.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { getNairaOp } from "@/server/beryva/naira/transfer.service";
import { SIMULATED_BANK } from "@/server/beryva/naira/providers/simulated";
import { createAd } from "@/server/beryva/p2p/ads.service";
import { getOrder, openOrder, orderStep, payWithNaira, rateOrder, type OrderAction } from "@/server/beryva/p2p/orders.service";
import { arbiterAddresses } from "@/server/beryva/p2p/arbiter";
import { moveDispute } from "@/server/admin/disputes.service";
import { signP2pSol, signSend, type SignRequest } from "@/lib/beryva/keys/sign";
import { deriveWallet } from "@/lib/beryva/keys/derive";
import { describeEvm } from "@/lib/beryva/tx/evm";
import { createUsdcAtaIx, usdcAta, TOKEN_PROGRAM } from "@/lib/beryva/creator/solana";
import { txExplorerUrl } from "@/lib/beryva/creator/config";
import { getAsset } from "@/lib/beryva/assets";
import { alchemySepoliaUrl, sepoliaRpcUrl } from "@/server/beryva/config";
import type { P2pAsset, P2pChain } from "@/lib/beryva/p2p/config";
import { sendSolanaTx } from "@/scripts/lib/solana-send";
import { confirmWithLock, nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";
import { actorOf } from "@/tests/helpers/admin";

const MINUTE = 60_000;
const PIN = "482913";
const key = () => randomUUID().replace(/-/g, "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const N = (naira: number) => naira * 100;
const log = (s: string) => console.log(s);

type Ctx = Awaited<ReturnType<typeof nairaUser>> & { entropy: Uint8Array; addresses: ReturnType<typeof deriveWallet>["addresses"] };
const links: { chain: P2pChain; run: string; step: string; url: string }[] = [];

beforeAll(() => {
  // tests/setup.ts already pointed MONGODB_URI at the in-memory server; .env.local can't override it.
  const mode = process.env.NODE_ENV;
  (process.env as Record<string, string>).NODE_ENV = "development";
  loadEnvConfig(process.cwd(), true, { info: () => {}, error: console.error }, true);
  (process.env as Record<string, string>).NODE_ENV = mode ?? "test";
  // Throwaway people: no live broadcasts to Supabase, no emails.
  for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_REALTIME_JWT_PRIVATE_KEY", "RESEND_API_KEY"]) delete process.env[k];
  useSimulatedNaira();
});

afterAll(() => {
  log("\n=== Transactions ===");
  for (const l of links) log(`${l.chain.padEnd(8)} ${l.run.padEnd(9)} ${l.step.padEnd(28)} ${l.url}`);
});

// ---------------------------------------------------------------------------
// People and wallets

async function person(tier: 1 | 2, opts: { first: string; last: string; deposit?: number }): Promise<Ctx> {
  const entropy = crypto.getRandomValues(new Uint8Array(16));
  const ctx = await nairaUser(entropy, { tier, ...opts });
  // Older than the new-account window, like a settled account.
  await User.collection.updateOne({ _id: ctx.user._id }, { $set: { createdAt: new Date(Date.now() - 30 * 24 * 3600_000) } });
  return { ...ctx, entropy, addresses: deriveWallet(entropy).addresses };
}

function solDeployer() {
  const raw = process.env.BERYL_NAMES_DEPLOYER_KEYPAIR?.trim();
  if (!raw) throw new Error("BERYL_NAMES_DEPLOYER_KEYPAIR isn't set.");
  const priv = Uint8Array.from(JSON.parse(raw) as number[]).slice(0, 32);
  return { priv, address: getAddressDecoder().decode(ed25519.getPublicKey(priv)) };
}

function evmDeployer() {
  const raw = process.env.BERYVA_DEPLOYER_PRIVATE_KEY?.trim();
  if (!raw) throw new Error("BERYVA_DEPLOYER_PRIVATE_KEY isn't set.");
  return privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
}

const evmTransport = () => http(alchemySepoliaUrl() ?? sepoliaRpcUrl() ?? undefined);

/** Keeps the throwaway wallets recoverable if the run stops with coins still in an escrow. */
function keepKeys(people: Record<string, Ctx>) {
  const dir = join(tmpdir(), "beryl-p2p-live");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${Date.now()}.json`);
  const body = Object.fromEntries(Object.entries(people).map(([k, c]) => [k, { entropy: Buffer.from(c.entropy).toString("hex"), sol: c.addresses.sol, evm: c.addresses.evm }]));
  writeFileSync(file, JSON.stringify(body, null, 2), { mode: 0o600 });
  log(`throwaway wallets (recovery entropy) saved to ${file}`);
}

async function fundSolana(seller: Ctx, buyer: Ctx, arbiter: string) {
  const d = solDeployer();
  const { createSolanaRpc } = await import("@solana/kit");
  const { solanaRpcUrls } = await import("@/server/beryva/config");
  const arbiterLamports = (await createSolanaRpc(solanaRpcUrls()[0]!).getBalance(address(arbiter)).send()).value;
  const transfer = (to: string, lamports: bigint) => ({
    programAddress: address("11111111111111111111111111111111"),
    accounts: [
      { address: address(d.address), role: AccountRole.WRITABLE_SIGNER },
      { address: address(to), role: AccountRole.WRITABLE },
    ],
    data: Uint8Array.from([2, 0, 0, 0, ...new Uint8Array(new BigUint64Array([lamports]).buffer)]),
  });
  const usdc = 2_000_000n;
  const tokenTransfer = {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: await usdcAta(d.address), role: AccountRole.WRITABLE },
      { address: await usdcAta(seller.addresses.sol), role: AccountRole.WRITABLE },
      { address: address(d.address), role: AccountRole.READONLY_SIGNER },
    ],
    data: Uint8Array.from([3, ...new Uint8Array(new BigUint64Array([usdc]).buffer)]),
  };
  const sig = await sendSolanaTx(
    "fund the throwaway accounts",
    [
      transfer(seller.addresses.sol, 100_000_000n),
      transfer(buyer.addresses.sol, 20_000_000n),
      ...(arbiterLamports < 10_000_000n ? [transfer(arbiter, 20_000_000n)] : []),
      await createUsdcAtaIx(d.address, seller.addresses.sol),
      tokenTransfer,
    ],
    d.priv
  );
  links.push({ chain: "solana", run: "setup", step: "fund seller, buyer, arbiter", url: txExplorerUrl("solana", sig) });
  log(`solana: funded seller ${seller.addresses.sol} (0.1 SOL, 2 USDC), buyer ${buyer.addresses.sol} (0.02 SOL), arbiter ${arbiter} (${arbiterLamports < 10_000_000n ? "0.02 SOL" : "already has enough"})`);
}

async function fundSepolia(seller: Ctx, buyer: Ctx, arbiter: string) {
  const account = evmDeployer();
  const wallet = createWalletClient({ account, chain: sepolia, transport: evmTransport() });
  const pub = createPublicClient({ chain: sepolia, transport: evmTransport() });
  log(`sepolia: deployer ${account.address} has ${formatEther(await pub.getBalance({ address: account.address }))} ETH, gas price ${(await pub.getGasPrice()) / 1_000_000n} mwei`);
  const send = async (step: string, tx: Promise<Hex>) => {
    const hash = await tx;
    await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    links.push({ chain: "sepolia", run: "setup", step, url: txExplorerUrl("sepolia", hash) });
  };
  // Sepolia gas is cheap (tens of wei at the time of writing): enough for the 0.001 ETH escrow plus fees.
  await send("fund seller 0.003 ETH", wallet.sendTransaction({ to: seller.addresses.evm as Hex, value: parseEther("0.003") }));
  await send("fund buyer 0.0005 ETH", wallet.sendTransaction({ to: buyer.addresses.evm as Hex, value: parseEther("0.0005") }));
  if ((await pub.getBalance({ address: arbiter as Hex })) < parseEther("0.001")) await send("fund arbiter 0.002 ETH", wallet.sendTransaction({ to: arbiter as Hex, value: parseEther("0.002") }));
  await send("fund seller 2 USDC", wallet.writeContract({ address: getAsset(sepolia.id, "USDC")!.tokenAddress!, abi: erc20Abi, functionName: "transfer", args: [seller.addresses.evm as Hex, parseUnits("2", 6)] }));
  log(`sepolia: funded seller ${seller.addresses.evm}, buyer ${buyer.addresses.evm}, arbiter ${arbiter}`);
}

// ---------------------------------------------------------------------------
// Steps, exactly as the order page and the key page do them

/** The key page: read the step back, confirm it with the lock (bound to this exact transaction), sign, submit, follow it. */
async function confirmOnKeyPage(ctx: Ctx, sendId: string): Promise<string> {
  const p = await prepareSend(ctx.actor, sendId);
  if (!p.ok) throw new Error(`prepare: ${p.reason}`);
  const s = p.prepared.send;
  const { payload, intentHash } = p.prepared.unsigned;
  const chain = s.p2p!.chain;
  const evm = chain === "sepolia" ? describeEvm(payload as Hex) : null;
  const req: SignRequest = {
    asset: s.asset,
    payload,
    intentHash,
    expect: { to: evm ? evm.to : s.to, amount: evm ? evm.amount.toString() : s.amount, kind: "p2p", p2p: { chain, intent: s.p2p!.intent } as never },
  };
  const proof = await ctx.browser.confirmWithPin(PIN, sendId, intentHash);
  if (!proof.ok) throw new Error("the lock refused");
  const { signed } = chain === "solana" ? await signP2pSol(ctx.entropy, req) : signSend(ctx.entropy, req);
  const sub = await submitSend(ctx.actor, sendId, signed);
  if (!sub.ok) throw new Error(`submit: ${sub.reason}`);
  for (let i = 0; i < 90; i++) {
    const row = (await BeryvaSend.findById(sendId))!;
    const now = await refreshSend(row, { force: true });
    if (now.status === "confirmed") return now.hash!;
    if (now.status === "failed") throw new Error(`step failed on chain: ${now.hash}`);
    await sleep(4000);
  }
  throw new Error(`step ${sendId} never confirmed`);
}

async function step(ctx: Ctx, orderId: string, action: OrderAction, run: string, chain: P2pChain) {
  // The public RPCs drop a read now and then (seen after the long wait for the deadline): try again.
  let r = await orderStep(ctx.actor, orderId, { action, idempotencyKey: key() });
  for (let i = 0; !r.ok && r.reason === "unavailable" && i < 5; i++) {
    await sleep(20_000);
    r = await orderStep(ctx.actor, orderId, { action, idempotencyKey: key() });
  }
  if (!r.ok) throw new Error(`${action}: ${r.message}`);
  for (const sendId of r.step.sendIds) {
    const hash = await confirmOnKeyPage(ctx, sendId);
    const label = (await BeryvaSend.findById(sendId).lean())!.p2p!.action;
    links.push({ chain, run, step: label, url: txExplorerUrl(chain, hash) });
    log(`${chain} ${run}: ${label} ${txExplorerUrl(chain, hash)}`);
  }
}

async function status(ctx: Ctx, orderId: string) {
  const o = await getOrder(ctx.userId, orderId);
  if (!o.ok) throw new Error(o.message);
  return o.order;
}

async function until(ctx: Ctx, orderId: string, want: string) {
  for (let i = 0; i < 60; i++) {
    const s = (await status(ctx, orderId)).status;
    if (s === want) return;
    await sleep(3000);
  }
  throw new Error(`order ${orderId} never became ${want}`);
}

async function payNaira(buyer: Ctx, orderId: string) {
  const r = await payWithNaira(buyer.actor, orderId, key());
  if (!r.ok) throw new Error(r.message);
  const op = await getNairaOp(buyer.actor, r.opId);
  if (!op.ok) throw new Error(op.message);
  const done = await confirmWithLock(buyer, op.op as { opId: string; intentHash: string | null });
  if (!done.ok) throw new Error("naira payment refused");
}

async function ad(seller: Ctx, chain: P2pChain, asset: P2pAsset, price: string, methods: ("bank" | "naira_balance")[]) {
  const r = await createAd(seller.actor, {
    side: "sell",
    chain,
    asset,
    priceType: "fixed",
    price,
    minNgn: N(1_000),
    maxNgn: N(20_000),
    methods,
    ...(methods.includes("bank") ? { bank: { bankCode: SIMULATED_BANK.code, accountNumber: seller.accountNumber! } } : {}),
    windowMinutes: 15,
    terms: "Live test run on test networks. Test coins only.",
    wallet: { source: "beryva" },
  });
  if (!r.ok) throw new Error(`ad: ${r.message}`);
  return r.ad.adId;
}

async function open(buyer: Ctx, adId: string, naira: number, method: "bank" | "naira_balance") {
  const r = await openOrder(buyer.actor, { adId, naira, method, wallet: { source: "beryva" }, idempotencyKey: key() });
  if (!r.ok) throw new Error(`open: ${r.message}`);
  return r.order.orderId;
}

// ---------------------------------------------------------------------------

describe("P2P live on the test networks", () => {
  it("happy path, timeout and dispute on Solana devnet and Sepolia", { timeout: 90 * MINUTE }, async () => {
    const seller = await person(2, { first: "Adaeze", last: "Okafor" });
    const buyer = await person(1, { first: "Tunde", last: "Bakare", deposit: N(50_000) });
    const arb = arbiterAddresses();
    if (!arb.solana || !arb.sepolia) throw new Error("Set P2P_ARBITER_SOLANA_KEYPAIR and P2P_ARBITER_EVM_PRIVATE_KEY in .env.local.");
    log(`seller ${seller.userId}: Solana ${seller.addresses.sol}, Sepolia ${seller.addresses.evm}`);
    log(`buyer  ${buyer.userId}: Solana ${buyer.addresses.sol}, Sepolia ${buyer.addresses.evm}`);
    keepKeys({ seller, buyer });
    await fundSolana(seller, buyer, arb.solana);
    await fundSepolia(seller, buyer, arb.sepolia);

    const solUsdc = await ad(seller, "solana", "USDC", "1600", ["naira_balance"]);
    const solSol = await ad(seller, "solana", "SOL", "250000", ["naira_balance"]);
    const evmUsdc = await ad(seller, "sepolia", "USDC", "1600", ["naira_balance", "bank"]);
    const evmEth = await ad(seller, "sepolia", "ETH", "5000000", ["naira_balance"]);

    // 2. Timeouts first: funded now, refunded once the payment window (15 min + 5 min slack) is over.
    const solTimeout = await open(buyer, solSol, N(5_000), "naira_balance"); // 0.02 SOL
    await step(seller, solTimeout, "fund", "timeout", "solana");
    await until(seller, solTimeout, "escrowed");
    const evmTimeout = await open(buyer, evmEth, N(5_000), "naira_balance"); // 0.001 ETH
    await step(seller, evmTimeout, "fund", "timeout", "sepolia");
    await until(seller, evmTimeout, "escrowed");

    // 1. Happy path in USDC on each chain.
    for (const [chain, adId] of [["solana", solUsdc], ["sepolia", evmUsdc]] as const) {
      const id = await open(buyer, adId, N(1_600), "naira_balance"); // 1 USDC
      await step(seller, id, "fund", "happy", chain);
      await until(buyer, id, "escrowed");
      await payNaira(buyer, id);
      await step(buyer, id, "mark_paid", "happy", chain);
      await until(seller, id, "paid");
      await step(seller, id, "release", "happy", chain);
      await until(buyer, id, "released");
      if (!(await rateOrder(buyer.userId, id, true)).ok || !(await rateOrder(seller.userId, id, true)).ok) throw new Error("rating failed");
      log(`${chain} happy: released and rated`);
    }

    // 3. Disputes, decided by an admin and signed by the arbiter key. One at a time: with both
    //    timeouts still open the buyer is at the limit of three open orders (MAX_OPEN_ORDERS).
    const admin = await actorOf("compliance");
    const decide = async (chain: P2pChain, id: string, to: "resolved_buyer" | "resolved_seller", reason: string) => {
      const disputeId = (await P2pOrder.findById(id).lean())!.disputeId!.toString();
      const review = await moveDispute(admin, disputeId, { state: "under_review", reason: "Reviewing the chat, proof and escrow." });
      if (!review.ok) throw new Error(review.message);
      const done = await moveDispute(admin, disputeId, { state: to, reason });
      if (!done.ok) throw new Error(`resolve: ${done.message}`);
      await until(buyer, id, to);
      const tx = (await status(buyer, id)).txs.at(-1)!;
      links.push({ chain, run: "dispute", step: `arbiter ${to}`, url: tx.url });
      log(`${chain} dispute: ${to} ${tx.url}`);
    };
    const solDispute = await open(buyer, solUsdc, N(1_600), "naira_balance");
    await step(seller, solDispute, "fund", "dispute", "solana");
    await until(buyer, solDispute, "escrowed");
    await payNaira(buyer, solDispute);
    await step(buyer, solDispute, "mark_paid", "dispute", "solana");
    await until(buyer, solDispute, "paid");
    await step(buyer, solDispute, "dispute", "dispute", "solana");
    await until(buyer, solDispute, "disputed");
    await decide("solana", solDispute, "resolved_buyer", "Live test: the naira ledger shows the buyer's payment reached the seller.");
    const evmDispute = await open(buyer, evmUsdc, N(1_600), "bank");
    await step(seller, evmDispute, "fund", "dispute", "sepolia");
    await until(buyer, evmDispute, "escrowed");
    await step(buyer, evmDispute, "mark_paid", "dispute", "sepolia");
    await until(seller, evmDispute, "paid");
    await step(seller, evmDispute, "dispute", "dispute", "sepolia");
    await until(seller, evmDispute, "disputed");
    await decide("sepolia", evmDispute, "resolved_seller", "Live test: no bank transfer reached the seller's verified account.");

    // 2, continued: wait out the deadline on chain, then the seller takes the coins back.
    const deadlines = await Promise.all([status(seller, solTimeout), status(seller, evmTimeout)]);
    const last = Math.max(...deadlines.map((o) => new Date(o.deadline!).getTime()));
    const wait = last - Date.now() + MINUTE;
    if (wait > 0) {
      log(`waiting ${Math.ceil(wait / MINUTE)} min for the payment windows to end`);
      await sleep(wait);
    }
    for (const [chain, id] of [["solana", solTimeout], ["sepolia", evmTimeout]] as const) {
      await step(seller, id, "refund", "timeout", chain);
      await until(seller, id, "refunded");
      log(`${chain} timeout: refunded`);
    }
  });
});
