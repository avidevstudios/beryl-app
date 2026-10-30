/**
 * Phase W-1: Beryl Names live on Solana devnet.
 *
 *   npm run names:devnet -- init      set up the program's config (the reserved-names authority)
 *   npm run names:devnet -- demo      register a test name, set its records and primary name,
 *                                     resolve it through the app's own server code, transfer it,
 *                                     and release it
 *   npm run names:devnet -- claim bitkorra korra
 *                                     Phase S-1: the deployer (the program's authority) registers
 *                                     these names for itself, so nobody else can take the brand's
 *                                     own names (no program change: the reserved list stays as is)
 *
 * Uses the throwaway devnet deployer in BERYL_NAMES_DEPLOYER_KEYPAIR (.env.local): it pays,
 * it's the upgrade authority, and `init` makes it the reserved-names authority. `demo` makes
 * two fresh throwaway wallets, funds them from the deployer with a little devnet SOL, and
 * prints every transaction with its Solana Explorer link. Never prints a private key.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { ed25519 } = await import("@noble/curves/ed25519");
  const kit = await import("@solana/kit");
  const { address, AccountRole, getAddressDecoder, createSolanaRpc } = kit;
  const { buildNameMessage } = await import("@/lib/beryva/names/tx");
  const program = await import("@/lib/beryva/names/program");
  const { explorerTxUrl, NAMES_PROGRAM_ID } = await import("@/lib/beryva/names/config");
  const { solanaRpcUrls } = await import("@/server/beryva/config");
  const { concatBytes, toB64 } = await import("@/lib/beryva/keys/bytes");

  const rpc = createSolanaRpc(solanaRpcUrls()[0]!);
  const raw = process.env.BERYL_NAMES_DEPLOYER_KEYPAIR?.trim();
  if (!raw) throw new Error("BERYL_NAMES_DEPLOYER_KEYPAIR isn't set in .env.local.");
  type Signer = { address: string; priv: Uint8Array };
  const fromSecret = (bytes: Uint8Array): Signer => ({ priv: bytes.slice(0, 32), address: getAddressDecoder().decode(ed25519.getPublicKey(bytes.slice(0, 32))) });
  const deployer = fromSecret(Uint8Array.from(JSON.parse(raw) as number[]));
  const fresh = (): Signer => fromSecret(ed25519.utils.randomPrivateKey());

  /** Signs a legacy message with its only signer and waits for "confirmed". */
  async function send(label: string, message: Uint8Array, signer: Signer): Promise<string> {
    const signature = ed25519.sign(message, signer.priv);
    const wire = toB64(concatBytes(Uint8Array.of(1), signature, message));
    const sig = await rpc.sendTransaction(wire as never, { encoding: "base64", preflightCommitment: "confirmed" }).send();
    for (let i = 0; i < 60; i++) {
      const { value } = await rpc.getSignatureStatuses([sig]).send();
      const s = value[0];
      if (s?.err) throw new Error(`${label} failed on chain: ${JSON.stringify(s.err)}`);
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(`${label.padEnd(28)} ${explorerTxUrl(sig)}`);
    return sig;
  }

  async function life() {
    const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    return { blockhash: value.blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
  }

  async function message(payer: string, instructions: Parameters<typeof kit.appendTransactionMessageInstructions>[0]) {
    const l = await life();
    const m = kit.appendTransactionMessageInstructions(
      instructions,
      kit.setTransactionMessageLifetimeUsingBlockhash({ blockhash: kit.blockhash(l.blockhash), lastValidBlockHeight: l.lastValidBlockHeight }, kit.setTransactionMessageFeePayer(address(payer), kit.createTransactionMessage({ version: "legacy" })))
    );
    return new Uint8Array(kit.getCompiledTransactionMessageEncoder().encode(kit.compileTransactionMessage(m)) as Uint8Array);
  }

  const mode = process.argv[2];
  if (mode === "init") {
    const [programData] = await kit.getProgramDerivedAddress({ programAddress: address("BPFLoaderUpgradeab1e11111111111111111111111"), seeds: [kit.getAddressEncoder().encode(address(NAMES_PROGRAM_ID))] });
    const ix = {
      programAddress: program.PROGRAM,
      accounts: [
        { address: await program.configPda(), role: AccountRole.WRITABLE },
        { address: address(deployer.address), role: AccountRole.WRITABLE_SIGNER },
        { address: program.PROGRAM, role: AccountRole.READONLY },
        { address: programData, role: AccountRole.READONLY },
        { address: program.SYSTEM_PROGRAM, role: AccountRole.READONLY },
      ],
      data: concatBytes(program.discriminator("global", "initialize"), kit.getAddressEncoder().encode(address(deployer.address)) as Uint8Array),
    };
    await send("initialize (authority)", await message(deployer.address, [ix]), deployer);
    console.log(`Reserved-names authority: ${deployer.address}`);
    return;
  }

  if (mode === "claim") {
    const { readName } = await import("@/server/beryva/names/names.service");
    const { nameForRegistration } = await import("@/lib/beryva/names/rules");
    const names = process.argv.slice(3);
    if (names.length === 0) throw new Error("Name the names to claim: npm run names:devnet -- claim bitkorra korra");
    for (const input of names) {
      const { name, problem } = nameForRegistration(input);
      if (problem) throw new Error(`"${input}" can't be registered (${problem}).`);
      const existing = await readName(name, { fresh: true });
      if (existing) {
        console.log(`${name.padEnd(28)} already registered, owner ${existing.owner}${existing.owner === deployer.address ? " (the authority)" : ""}`);
        continue;
      }
      await send(`register ${name}`, await buildNameMessage({ action: "register", name, owner: deployer.address }, await life()), deployer);
    }
    console.log(`Held by the authority: ${deployer.address}`);
    return;
  }

  if (mode === "demo") {
    const { setNamesChainForTests } = await import("@/server/beryva/names/chain");
    const { readName, resolveNameForAsset } = await import("@/server/beryva/names/names.service");
    const { connectToDatabase } = await import("@/lib/mongodb");
    const mongoose = (await import("mongoose")).default;
    setNamesChainForTests(null);
    await connectToDatabase();

    const alice = fresh();
    const bob = fresh();
    const name = `w1-demo-${Date.now().toString(36)}`;
    console.log(`Test wallets: ${alice.address} (holder), ${bob.address} (new owner). Name: ${name}.beryl`);
    const fund = (to: string, lamports: bigint) => ({
      programAddress: program.SYSTEM_PROGRAM,
      accounts: [
        { address: address(deployer.address), role: AccountRole.WRITABLE_SIGNER },
        { address: address(to), role: AccountRole.WRITABLE },
      ],
      data: concatBytes(Uint8Array.of(2, 0, 0, 0), new Uint8Array(new BigUint64Array([lamports]).buffer)),
    });
    await send("fund test wallets", await message(deployer.address, [fund(alice.address, 30_000_000n), fund(bob.address, 10_000_000n)]), deployer);

    const records = { evm: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266", sol: null, btc: "tb1qquv9lg5g2r4jkr0ahun0ddfg5xntxjelvmc7t8", avatar: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" };
    const step = async (label: string, intent: Parameters<typeof buildNameMessage>[0], signer: Signer) => send(label, await buildNameMessage(intent, await life()), signer);

    await step("register", { action: "register", name, owner: alice.address }, alice);
    await step("update_records", { action: "update_records", name, owner: alice.address, records }, alice);
    await step("set_primary", { action: "set_primary", name, owner: alice.address }, alice);

    const record = await readName(name, { fresh: true });
    console.log(`Resolved by the app: owner ${record?.owner}`);
    for (const asset of ["ETH", "SOL", "BTC"] as const) {
      const r = await resolveNameForAsset(name, asset);
      console.log(`  ${asset}: ${r.ok ? r.address : r.message}`);
    }

    await step("clear_primary", { action: "clear_primary", name, owner: alice.address }, alice);
    await step("transfer_name", { action: "transfer_name", name, owner: alice.address, newOwner: bob.address }, alice);
    console.log(`After transfer: owner ${(await readName(name, { fresh: true }))?.owner}`);
    await step("release", { action: "release", name, owner: bob.address, withPrimary: false }, bob);
    console.log(`After release: ${(await readName(name, { fresh: true })) ? "still registered" : "free again"}`);
    await mongoose.disconnect();
    return;
  }
  console.log("Usage: npm run names:devnet -- init | demo | claim <name> [name…]");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Failed.");
  process.exit(1);
});
