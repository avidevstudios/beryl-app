import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddressEncoder } from "@solana/kit";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { DemoSlot } from "@/models/demo/DemoSlot";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { setCreatorChainForTests, type CreatorChainReader } from "@/server/beryva/creator/chain";
import { discriminator } from "@/lib/beryva/names/program";
import { tipsConfigPda } from "@/lib/beryva/creator/solana";
import { DEVNET_USDC_MINT } from "@/lib/beryva/creator/config";
import { startDemo } from "@/server/demo/account.service";
import { ensureSlotRecords } from "@/server/demo/pool.service";
import { welcomeTip } from "@/server/demo/cast-actions.service";
import { CAST } from "@/server/demo/cast";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { TEST_DEMO_SEED } from "@/tests/demo/helpers";

// Phase DEMO: a new demo visitor gets a real tip from the demo cast, through the normal tip flow,
// signed by the server for the cast's pool wallet.

const TREASURY = "21FxQJZ4xA4jXf2gJ4WPzY3RgT3bbzW3t9qkkZstRrVe";
const addr = getAddressEncoder();
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const configBytes = () =>
  cat(discriminator("account", "Config"), addr.encode(TREASURY as never) as Uint8Array, Uint8Array.of(0), addr.encode(TREASURY as never) as Uint8Array, addr.encode(DEVNET_USDC_MINT as never) as Uint8Array, Uint8Array.of(0, 0), Uint8Array.of(255));

let net: FakeNetworks;
const balances = new Map<string, bigint>();

function creatorReader(accounts: Map<string, Uint8Array>): CreatorChainReader {
  return {
    sol: {
      account: async (a) => accounts.get(a) ?? null,
      programSignatures: async () => [],
      transaction: async () => null,
      balance: async (a) => balances.get(a) ?? 0n,
      tokenAmount: async () => null,
    },
    evm: { blockNumber: async () => 100n, logs: async () => [], receiptLogs: async () => null, hasAccess: async () => false, post: async () => null, feeBps: async () => 0 },
  };
}

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes(), CreatorPayment.createIndexes()]);
});

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://bitkorra.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("DEMO_WALLET_SEED", TEST_DEMO_SEED);
  net = new FakeNetworks();
  setSendChainsForTests(net.chains());
  setCreatorChainForTests(creatorReader(new Map([[await tipsConfigPda(), configBytes()]])));
});

afterEach(() => {
  setSendChainsForTests(null);
  setCreatorChainForTests(null);
  vi.unstubAllEnvs();
});

describe("the welcome tip", () => {
  it("one of the cast tips the new visitor 0.001 SOL on devnet, once", async () => {
    await ensureSlotRecords([0, 1, ...CAST.map((c) => c.slot)]);
    await DemoSlot.updateMany({ kind: "visitor" }, { $set: { ready: true } });
    for (const s of await DemoSlot.find({ kind: "cast" }).lean()) {
      balances.set(s.addresses.sol, 1_000_000_000n);
      net.sol.set(s.addresses.sol, 1_000_000_000n);
    }
    const res = await startDemo({ userAgent: "Chrome", ip: "198.51.100.90" });
    if (!res.ok) throw new Error("refused");

    expect(await welcomeTip(res.userId)).toBe("sent");
    const payment = await CreatorPayment.findOne({ creatorUserId: res.userId }).lean();
    expect(payment).toMatchObject({ kind: "tip", chain: "solana", asset: "SOL", amount: "1000000", method: "beryva" });
    expect(net.solBroadcasts).toHaveLength(1);
    const approval = await BeryvaApproval.findOne({ userId: payment!.payerUserId }).lean();
    expect(approval?.method).toBe("demo");

    // Once per visitor.
    expect(await welcomeTip(res.userId)).toBe("skipped");
    expect(net.solBroadcasts).toHaveLength(1);
  });

  it("does nothing where no demo keys are set (Beryl) or for an account without a pool wallet", async () => {
    vi.stubEnv("DEMO_WALLET_SEED", "");
    const res = await startDemo({ userAgent: "Chrome", ip: "198.51.100.91" });
    if (!res.ok) throw new Error("refused");
    expect(res.hasWallet).toBe(false);
    expect(await welcomeTip(res.userId)).toBe("skipped");
    expect(net.solBroadcasts).toHaveLength(0);
  });
});
