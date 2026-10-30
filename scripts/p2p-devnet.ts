/**
 * Phase I-8: the P2P escrow, live on the test networks.
 *
 *   npm run p2p:devnet -- init       set up Beryl Escrow's config on Solana devnet: owner and treasury the
 *                                    deployer, arbiter the dedicated arbiter key (P2P_ARBITER_SOLANA_KEYPAIR),
 *                                    accepted token Circle's devnet USDC, fee 0
 *   npm run p2p:devnet -- live       the live runs through the app's own services (scripts/p2p-live.test.ts)
 *   npm run p2p:devnet -- refund <keys file> <funding tx>...
 *                                    a live run that stopped early: the seller takes back each escrow named by
 *                                    its funding transaction (a Solana signature or a Sepolia hash) once its
 *                                    deadline has passed, signed with the saved throwaway seller key and built
 *                                    with the app's own builders
 *
 * Uses the throwaway deployer (BERYL_NAMES_DEPLOYER_KEYPAIR). Prints transaction links, never a key.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const mode = process.argv[2];
  if (mode === "live") {
    // Runs under vitest: the test browser (lock, PIN, device keys) and an in-memory database.
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync("npx", ["vitest", "run", "scripts/p2p-live.test.ts", "--testTimeout=5400000", "--hookTimeout=120000"], {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: { ...process.env, P2P_LIVE: "1" },
    });
    process.exit(r.status ?? 1);
  }
  if (mode === "refund") return refund(process.argv[3], process.argv.slice(4));
  if (mode !== "init") {
    console.log("Usage: npm run p2p:devnet -- init | live | refund <keys file> <funding tx>...");
    return;
  }
  const { ed25519 } = await import("@noble/curves/ed25519");
  const kit = await import("@solana/kit");
  const { address, AccountRole, getAddressDecoder, getAddressEncoder } = kit;
  const p = await import("@/lib/beryva/p2p/solana");
  const { discriminator } = await import("@/lib/beryva/names/program");
  const { DEVNET_USDC_MINT, txExplorerUrl } = await import("@/lib/beryva/creator/config");
  const { ESCROW_PROGRAM_ID } = await import("@/lib/beryva/p2p/config");
  const { sendSolanaTx } = await import("./lib/solana-send");
  const { concatBytes } = await import("@/lib/beryva/keys/bytes");
  const raw = process.env.BERYL_NAMES_DEPLOYER_KEYPAIR?.trim();
  const arb = process.env.P2P_ARBITER_SOLANA_KEYPAIR?.trim();
  if (!raw || !arb) throw new Error("BERYL_NAMES_DEPLOYER_KEYPAIR and P2P_ARBITER_SOLANA_KEYPAIR must be set in .env.local.");
  const pub = (bytes: number[]) => getAddressDecoder().decode(ed25519.getPublicKey(Uint8Array.from(bytes).slice(0, 32)));
  const deployerBytes = JSON.parse(raw) as number[];
  const deployer = pub(deployerBytes);
  const arbiter = pub(JSON.parse(arb) as number[]);
  const [programData] = await kit.getProgramDerivedAddress({ programAddress: address("BPFLoaderUpgradeab1e11111111111111111111111"), seeds: [getAddressEncoder().encode(address(ESCROW_PROGRAM_ID))] });
  const k = (a: string) => getAddressEncoder().encode(address(a)) as Uint8Array;
  const init = {
    programAddress: p.ESCROW_PROGRAM,
    accounts: [
      { address: await p.escrowConfigPda(), role: AccountRole.WRITABLE },
      { address: address(deployer), role: AccountRole.WRITABLE_SIGNER },
      { address: address(DEVNET_USDC_MINT), role: AccountRole.READONLY },
      { address: p.ESCROW_PROGRAM, role: AccountRole.READONLY },
      { address: programData, role: AccountRole.READONLY },
      { address: address("11111111111111111111111111111111"), role: AccountRole.READONLY },
    ],
    data: concatBytes(discriminator("global", "initialize"), k(deployer), k(arbiter), k(deployer)),
  };
  const sig = await sendSolanaTx("initialize (escrow config)", [init], Uint8Array.from(deployerBytes).slice(0, 32));
  console.log(`initialize (escrow config)     ${txExplorerUrl("solana", sig)}`);
  console.log(`Owner and treasury: ${deployer}. Arbiter: ${arbiter}. Token: ${DEVNET_USDC_MINT}. Fee: 0.`);
}

/** Refunds escrows a stopped live run left behind (the payment window over, never marked paid). */
async function refund(keysFile: string | undefined, txs: string[]) {
  if (!keysFile || !txs.length) throw new Error("Usage: npm run p2p:devnet -- refund <keys file> <funding tx>...");
  const { readFileSync } = await import("node:fs");
  const { ed25519 } = await import("@noble/curves/ed25519");
  const { HDKey } = await import("@scure/bip32");
  const { createPublicClient, createWalletClient, http } = await import("viem");
  const { privateKeyToAccount } = await import("viem/accounts");
  const { sepolia } = await import("viem/chains");
  const { createSolanaRpc, getAddressDecoder } = await import("@solana/kit");
  const { DERIVATION_PATHS, seedFromEntropy } = await import("@/lib/beryva/keys/derive");
  const { slip10Ed25519 } = await import("@/lib/beryva/keys/slip10");
  const p = await import("@/lib/beryva/p2p/solana");
  const e = await import("@/lib/beryva/p2p/evm");
  const { txExplorerUrl } = await import("@/lib/beryva/creator/config");
  const { alchemySepoliaUrl, sepoliaRpcUrl, solanaRpcUrls } = await import("@/server/beryva/config");
  const { calm, latestLife, sendSignedMessage } = await import("./lib/solana-send");

  const seller = (JSON.parse(readFileSync(keysFile, "utf8")) as { seller: { entropy: string; sol: string; evm: string } }).seller;
  const seed = seedFromEntropy(Uint8Array.from(Buffer.from(seller.entropy, "hex")));
  const solPriv = slip10Ed25519(seed, DERIVATION_PATHS.sol);
  const evmAccount = privateKeyToAccount(`0x${Buffer.from(HDKey.fromMasterSeed(seed).derive(DERIVATION_PATHS.evm).privateKey!).toString("hex")}`);
  const rpc = createSolanaRpc(solanaRpcUrls()[0]!);
  const transport = http(alchemySepoliaUrl() ?? sepoliaRpcUrl() ?? undefined);
  const pub = createPublicClient({ chain: sepolia, transport });
  const now = () => Math.floor(Date.now() / 1000);

  for (const tx of txs) {
    if (tx.startsWith("0x")) {
      const receipt = await pub.getTransactionReceipt({ hash: tx as `0x${string}` });
      const funded = receipt.logs.map((l) => e.decodeEscrowLog(l as never)).find((x) => x?.name === "EscrowFunded");
      if (!funded || funded.name !== "EscrowFunded") throw new Error(`${tx}: no EscrowFunded event from Beryl Escrow.`);
      if (funded.seller.toLowerCase() !== evmAccount.address.toLowerCase()) throw new Error(`${tx}: not this seller's escrow.`);
      if (funded.deadline >= now()) throw new Error(`${tx}: the deadline hasn't passed yet.`);
      const call = e.buildEscrowCall({ action: "refund", signer: evmAccount.address, key: funded.key });
      const hash = await createWalletClient({ account: evmAccount, chain: sepolia, transport }).sendTransaction({ to: call.to, data: call.data, value: call.value });
      const done = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (done.status !== "success") throw new Error(`refund reverted: ${hash}`);
      console.log(`sepolia refund ${txExplorerUrl("sepolia", hash)}`);
    } else {
      const info = await calm(() => rpc.getTransaction(tx as never, { encoding: "json", maxSupportedTransactionVersion: 0 }).send());
      const funded = p.escrowEventsFromLogs((info?.meta?.logMessages ?? []) as string[]).find((x) => x.name === "EscrowFunded");
      if (!funded || funded.name !== "EscrowFunded") throw new Error(`${tx}: no EscrowFunded event from Beryl Escrow.`);
      if (funded.seller !== seller.sol) throw new Error(`${tx}: not this seller's escrow.`);
      if (funded.deadline >= now()) throw new Error(`${tx}: the deadline hasn't passed yet.`);
      const intent = { action: "refund" as const, asset: funded.mint ? ("USDC" as const) : ("SOL" as const), signer: seller.sol, escrow: funded.escrow, seller: seller.sol, buyer: funded.buyer, treasury: null };
      const message = await p.buildEscrowMessage(intent, await latestLife());
      const check = await p.checkEscrowMessage(message, intent);
      if (!check.ok) throw new Error(check.message);
      if (getAddressDecoder().decode(ed25519.getPublicKey(solPriv)) !== seller.sol) throw new Error("The saved key isn't this seller's.");
      const sig = await sendSignedMessage("refund", message, solPriv);
      console.log(`solana refund  ${txExplorerUrl("solana", sig)}`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Failed.");
  process.exit(1);
});
