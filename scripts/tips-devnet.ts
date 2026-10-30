/**
 * Phase W-2: creator tips and paid posts, live on the test networks.
 *
 *   npm run tips:devnet -- init      set up Beryl Tips' config on Solana devnet (authority and
 *                                    treasury: the deployer; accepted token: Circle's devnet USDC; fee 0)
 *   npm run tips:devnet -- solana    a tip in SOL and in devnet USDC, two paid posts (SOL, USDC)
 *                                    registered and bought, then read back by the app's own code
 *   npm run tips:devnet -- sepolia   the same on Sepolia with ETH and Circle's test USDC
 *
 * Built with the app's own transaction builders (lib/beryva/creator), so this exercises the
 * same bytes the key worker checks. Uses the throwaway deployers in .env.local
 * (BERYL_NAMES_DEPLOYER_KEYPAIR on Solana, BERYVA_DEPLOYER_PRIVATE_KEY on Sepolia) and fresh
 * throwaway creator wallets funded from them. Prints every transaction link. Never prints a key.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function solana(mode: "init" | "demo") {
  const { ed25519 } = await import("@noble/curves/ed25519");
  const kit = await import("@solana/kit");
  const { address, AccountRole, getAddressDecoder, getAddressEncoder, createSolanaRpc } = kit;
  const t = await import("@/lib/beryva/creator/solana");
  const { discriminator } = await import("@/lib/beryva/names/program");
  const { TIPS_PROGRAM_ID, DEVNET_USDC_MINT, txExplorerUrl } = await import("@/lib/beryva/creator/config");
  const { paidPostId, tipReference, hex32 } = await import("@/lib/beryva/creator/reference");
  const { solanaRpcUrls } = await import("@/server/beryva/config");
  const { concatBytes, toB64 } = await import("@/lib/beryva/keys/bytes");

  const rpc = createSolanaRpc(solanaRpcUrls()[0]!);
  const raw = process.env.BERYL_NAMES_DEPLOYER_KEYPAIR?.trim();
  if (!raw) throw new Error("BERYL_NAMES_DEPLOYER_KEYPAIR isn't set in .env.local.");
  type Signer = { address: string; priv: Uint8Array };
  const fromSecret = (bytes: Uint8Array): Signer => ({ priv: bytes.slice(0, 32), address: getAddressDecoder().decode(ed25519.getPublicKey(bytes.slice(0, 32))) });
  const deployer = fromSecret(Uint8Array.from(JSON.parse(raw) as number[]));
  const fresh = (): Signer => fromSecret(ed25519.utils.randomPrivateKey());
  const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);

  /** The public devnet RPC rate-limits (429): wait and try again. Resending the same signed transaction is harmless. */
  async function calm<T>(fn: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (err) {
        const limited = /429|Too Many Requests/.test(String((err as Error)?.message ?? err)) || (err as { context?: { statusCode?: number } })?.context?.statusCode === 429;
        if (!limited || i >= 8) throw err;
        await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
      }
    }
  }
  async function life() {
    const { value } = await calm(() => rpc.getLatestBlockhash({ commitment: "confirmed" }).send());
    return { blockhash: value.blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
  }
  async function send(label: string, message: Uint8Array, signer: Signer): Promise<string> {
    const signature = ed25519.sign(message, signer.priv);
    const wire = toB64(concatBytes(Uint8Array.of(1), signature, message));
    let sig;
    try {
      sig = await calm(() => rpc.sendTransaction(wire as never, { encoding: "base64", preflightCommitment: "confirmed" }).send());
    } catch (err) {
      // Refused before it ran: ask the network to simulate it and say why (its error and the program's logs).
      const { value } = await rpc.simulateTransaction(wire as never, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }).send();
      throw new Error(`${label} refused: ${JSON.stringify(value.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}\n${(value.logs ?? []).join("\n")}`, { cause: err });
    }
    for (let i = 0; i < 60; i++) {
      const { value } = await calm(() => rpc.getSignatureStatuses([sig]).send());
      const s = value[0];
      if (s?.err) throw new Error(`${label} failed on chain: ${JSON.stringify(s.err)}`);
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    console.log(`${label.padEnd(30)} ${txExplorerUrl("solana", sig)}`);
    return sig;
  }
  async function message(payer: string, instructions: Parameters<typeof kit.appendTransactionMessageInstructions>[0]) {
    const l = await life();
    const m = kit.appendTransactionMessageInstructions(
      instructions,
      kit.setTransactionMessageLifetimeUsingBlockhash({ blockhash: kit.blockhash(l.blockhash), lastValidBlockHeight: l.lastValidBlockHeight }, kit.setTransactionMessageFeePayer(address(payer), kit.createTransactionMessage({ version: "legacy" })))
    );
    return new Uint8Array(kit.getCompiledTransactionMessageEncoder().encode(kit.compileTransactionMessage(m)) as Uint8Array);
  }
  const SYSTEM = address("11111111111111111111111111111111");
  const createAta = async (payer: string, owner: string) => ({
    programAddress: t.ATA_PROGRAM,
    accounts: [
      { address: address(payer), role: AccountRole.WRITABLE_SIGNER },
      { address: await t.usdcAta(owner), role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.READONLY },
      { address: t.USDC_MINT, role: AccountRole.READONLY },
      { address: SYSTEM, role: AccountRole.READONLY },
      { address: t.TOKEN_PROGRAM, role: AccountRole.READONLY },
    ],
    data: Uint8Array.of(1),
  });

  if (mode === "init") {
    const [programData] = await kit.getProgramDerivedAddress({ programAddress: address("BPFLoaderUpgradeab1e11111111111111111111111"), seeds: [getAddressEncoder().encode(address(TIPS_PROGRAM_ID))] });
    const ix = {
      programAddress: t.TIPS_PROGRAM,
      accounts: [
        { address: await t.tipsConfigPda(), role: AccountRole.WRITABLE },
        { address: address(deployer.address), role: AccountRole.WRITABLE_SIGNER },
        { address: address(DEVNET_USDC_MINT), role: AccountRole.READONLY },
        { address: t.TIPS_PROGRAM, role: AccountRole.READONLY },
        { address: programData, role: AccountRole.READONLY },
        { address: SYSTEM, role: AccountRole.READONLY },
      ],
      data: concatBytes(discriminator("global", "initialize"), getAddressEncoder().encode(address(deployer.address)) as Uint8Array, getAddressEncoder().encode(address(deployer.address)) as Uint8Array),
    };
    // The treasury's USDC account too, so a fee could be turned on later without another step.
    await send("initialize (config)", await message(deployer.address, [ix, await createAta(deployer.address, deployer.address)]), deployer);
    console.log(`Authority and treasury: ${deployer.address}. Accepted token: ${DEVNET_USDC_MINT}. Fee: 0.`);
    return;
  }

  const { indexCreatorEvents } = await import("@/server/beryva/creator/indexer");
  const { CreatorChainEvent } = await import("@/models/beryva/creator/CreatorChainEvent");
  const { connectToDatabase } = await import("@/lib/mongodb");
  const mongoose = (await import("mongoose")).default;
  const config = t.decodeTipsConfig(Uint8Array.from(Buffer.from((await calm(async () => rpc.getAccountInfo(await t.tipsConfigPda(), { encoding: "base64" }).send())).value!.data[0], "base64")));

  const creator = fresh();
  const fan = deployer;
  console.log(`Fan (tipper and buyer): ${fan.address}. Creator (fresh): ${creator.address}.`);
  const fund = {
    programAddress: SYSTEM,
    accounts: [
      { address: address(deployer.address), role: AccountRole.WRITABLE_SIGNER },
      { address: address(creator.address), role: AccountRole.WRITABLE },
    ],
    data: concatBytes(Uint8Array.of(2, 0, 0, 0), u64(20_000_000n)),
  };
  await send("fund the creator (0.02 SOL)", await message(deployer.address, [fund]), deployer);

  const base = { payer: fan.address, creator: creator.address, treasury: config.treasury, withTreasuryToken: false };
  const step = async (label: string, intent: Parameters<typeof t.buildTipsMessage>[0], signer: Signer) => send(label, await t.buildTipsMessage(intent, await life()), signer);
  const ref = hex32(tipReference("profile", "w2-demo")).slice(2);
  const sigs: string[] = [];
  sigs.push(await step("tip 0.01 SOL", { action: "tip", asset: "SOL", ...base, amount: "10000000", reference: ref, createCreatorAta: false }, fan));
  sigs.push(await step("tip 0.5 devnet USDC", { action: "tip", asset: "USDC", ...base, amount: "500000", reference: ref, createCreatorAta: true }, fan));

  const solId = hex32(paidPostId("channel_post", `w2-demo-sol-${Date.now()}`)).slice(2);
  const usdcId = hex32(paidPostId("channel_post", `w2-demo-usdc-${Date.now()}`)).slice(2);
  sigs.push(await step("register post (0.02 SOL)", { action: "register", asset: "SOL", creator: creator.address, postId: solId, price: "20000000" }, creator));
  sigs.push(await step("register post (0.25 USDC)", { action: "register", asset: "USDC", creator: creator.address, postId: usdcId, price: "250000" }, creator));
  const solPost = await t.postPda(creator.address, Uint8Array.from(Buffer.from(solId, "hex")));
  const usdcPost = await t.postPda(creator.address, Uint8Array.from(Buffer.from(usdcId, "hex")));
  sigs.push(await step("buy SOL post", { action: "buy", asset: "SOL", ...base, post: solPost, maxPrice: "20000000", createCreatorAta: false }, fan));
  sigs.push(await step("buy USDC post", { action: "buy", asset: "USDC", ...base, post: usdcPost, maxPrice: "250000", createCreatorAta: false }, fan));

  for (const post of [solPost, usdcPost]) {
    const access = await t.accessPda(post, fan.address);
    const { value } = await calm(() => rpc.getAccountInfo(access, { encoding: "base64" }).send());
    console.log(`access record ${access}: ${value ? "exists" : "MISSING"}`);
  }
  await connectToDatabase();
  await indexCreatorEvents({ chains: ["solana"], force: true });
  const rows = await CreatorChainEvent.find({ chain: "solana", txHash: { $in: sigs } }).sort({ at: 1 }).lean();
  console.log("Read back by the app's event index:");
  for (const r of rows) console.log(`  ${r.name.padEnd(18)} ${r.asset ?? ""} ${r.amount ?? r.price ?? ""} fee ${r.fee ?? "-"}`);
  await mongoose.disconnect();
}

async function sepolia() {
  const viem = await import("viem");
  const { privateKeyToAccount, generatePrivateKey } = await import("viem/accounts");
  const { sepolia: chain } = await import("viem/chains");
  const c = await import("@/lib/beryva/creator/evm");
  const { paidPostId, tipReference, hex32 } = await import("@/lib/beryva/creator/reference");
  const { txExplorerUrl } = await import("@/lib/beryva/creator/config");
  const { alchemySepoliaUrl, sepoliaRpcUrl } = await import("@/server/beryva/config");
  const key = process.env.BERYVA_DEPLOYER_PRIVATE_KEY?.trim();
  if (!key) throw new Error("BERYVA_DEPLOYER_PRIVATE_KEY isn't set in .env.local.");
  const transport = viem.http(alchemySepoliaUrl() ?? sepoliaRpcUrl()!);
  const pub = viem.createPublicClient({ chain, transport });
  const fan = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as `0x${string}`);
  const creator = privateKeyToAccount(generatePrivateKey());
  const wallet = (a: typeof fan) => viem.createWalletClient({ account: a, chain, transport });
  console.log(`Fan (tipper and buyer): ${fan.address}. Creator (fresh): ${creator.address}.`);
  const send = async (label: string, who: typeof fan, call: { to: `0x${string}`; data?: `0x${string}`; value: bigint }) => {
    const hash = await wallet(who).sendTransaction({ to: call.to, data: call.data, value: call.value });
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    console.log(`${label.padEnd(30)} ${txExplorerUrl("sepolia", hash)}`);
    return r;
  };
  await send("fund the creator (0.003 ETH)", fan, { to: creator.address, value: viem.parseEther("0.003") });
  const ref = hex32(tipReference("profile", "w2-demo"));
  const out: { name: string; logs: number }[] = [];
  const run = async (label: string, who: typeof fan, i: Parameters<typeof c.buildCreatorCall>[0]) => {
    const r = await send(label, who, c.buildCreatorCall(i));
    for (const log of r.logs) {
      const e = c.decodeCreatorLog({ address: log.address, topics: log.topics as `0x${string}`[], data: log.data });
      if (e) out.push({ name: `${label}: ${e.name}`, logs: 1 });
    }
  };
  await run("tip 0.0005 ETH", fan, { action: "tip", asset: "ETH", payer: fan.address, creator: creator.address, amount: viem.parseEther("0.0005").toString(), reference: ref });
  await run("approve 0.5 USDC (tips)", fan, { action: "approve", payer: fan.address, spender: "tips", amount: "500000" });
  await run("tip 0.5 test USDC", fan, { action: "tip", asset: "USDC", payer: fan.address, creator: creator.address, amount: "500000", reference: ref });
  const ethId = hex32(paidPostId("channel_post", `w2-demo-eth-${Date.now()}`));
  const usdcId = hex32(paidPostId("channel_post", `w2-demo-usdc-${Date.now()}`));
  await run("register post (0.001 ETH)", creator, { action: "register", asset: "ETH", creator: creator.address, postId: ethId, price: viem.parseEther("0.001").toString() });
  await run("register post (0.25 USDC)", creator, { action: "register", asset: "USDC", creator: creator.address, postId: usdcId, price: "250000" });
  const ethKey = c.evmPostKey(creator.address, ethId);
  const usdcKey = c.evmPostKey(creator.address, usdcId);
  await run("buy ETH post", fan, { action: "buy", asset: "ETH", payer: fan.address, key: ethKey, price: viem.parseEther("0.001").toString() });
  await run("approve 0.25 USDC (posts)", fan, { action: "approve", payer: fan.address, spender: "paidPosts", amount: "250000" });
  await run("buy USDC post", fan, { action: "buy", asset: "USDC", payer: fan.address, key: usdcKey, price: "250000" });
  for (const k of [ethKey, usdcKey]) {
    const has = await pub.readContract({ address: c.postsContract(), abi: c.POSTS_ABI, functionName: "hasAccess", args: [k, fan.address] });
    console.log(`hasAccess(${k.slice(0, 10)}…, fan): ${has}`);
  }
  console.log(`Events decoded by the app: ${out.map((o) => o.name).join("; ")}`);
}

async function main() {
  const mode = process.argv[2];
  if (mode === "init") return solana("init");
  if (mode === "solana") return solana("demo");
  if (mode === "sepolia") return sepolia();
  console.log("Usage: npm run tips:devnet -- init | solana | sepolia");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Failed.");
  // A refused transaction: the program's own logs say why (they hold no keys).
  const logs = (err as { context?: { logs?: string[] }; cause?: { context?: { logs?: string[] } } })?.context?.logs ?? (err as { cause?: { context?: { logs?: string[] } } })?.cause?.context?.logs;
  if (logs) for (const line of logs) console.error(line);
  else {
    const ctx = (err as { context?: unknown; cause?: { context?: unknown } })?.context ?? (err as { cause?: { context?: unknown } })?.cause?.context;
    if (ctx) console.error(JSON.stringify(ctx, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  }
  process.exit(1);
});
