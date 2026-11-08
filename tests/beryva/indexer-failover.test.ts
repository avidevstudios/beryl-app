import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEther } from "viem";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Notification } from "@/models/Misc";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { parseAlchemyTransfers, setEvmIndexerForTests, type EvmIndexer, type IndexedTransfer } from "@/server/beryva/indexer/alchemy";
import { scanWallet } from "@/server/beryva/send/scan";
import { BroadcastRejectedError, sendChains, setSendChainsForTests } from "@/server/beryva/send/chains";
import { multichainReader, NetworkUnavailableError, setMultichainReaderForTests } from "@/server/beryva/multichain-reader";
import { FAILOVER_COOLDOWN_MS, orderEndpoints, resetFailoverForTests, withFailover } from "@/server/beryva/failover";
import { alchemySepoliaUrl, bitcoinEsploraUrls, sepoliaRpcUrl, solanaRpcUrls } from "@/server/beryva/config";
import { walletAsset } from "@/lib/beryva/networks";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { walletUser } from "@/tests/helpers/beryva-browser";

// Phase I-6, part 0: the Sepolia indexer (Alchemy) for ETH and USDC from
// outside Beryl, and a second provider for Bitcoin signet and Solana devnet.

const JUNK = () => mnemonicToEntropy("test test test test test test test test test test test junk", wordlist);
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const OUTSIDE = "0x58a57ed9d8d624cbd12e2c467d34787555bb1b25";
const USDC = walletAsset("USDC")!.tokenAddress!.toLowerCase();
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

beforeAll(async () => {
  await Promise.all([BeryvaTransfer.createIndexes(), BeryvaWallet.createIndexes(), Notification.createIndexes()]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setEvmIndexerForTests(undefined);
  setSendChainsForTests(null);
  setMultichainReaderForTests(null);
  resetFailoverForTests();
});

describe("Alchemy transfers", () => {
  it("reads exact amounts from the raw hex (never the rounded number), ETH and USDC only", () => {
    const page = parseAlchemyTransfers({
      transfers: [
        { hash: hash(1), from: OUTSIDE, to: ME, asset: "ETH", category: "external", blockNum: "0x10", value: 0.1, rawContract: { value: "0x16345785d8a0000", address: null }, metadata: { blockTimestamp: "2026-10-20T10:00:00.000Z" } },
        { hash: hash(2), from: "0x" + "33".repeat(20), to: ME, asset: "ETH", category: "internal", blockNum: "0x11", value: 0.000001, rawContract: { value: "0xe8d4a51000" } },
        { hash: hash(3), from: OUTSIDE, to: ME, asset: "USDC", category: "erc20", blockNum: "0x12", value: 25, rawContract: { value: "0x17d7840", address: USDC.toUpperCase().replace("0X", "0x") } },
        { hash: hash(4), from: OUTSIDE, to: ME, asset: "DAI", category: "erc20", blockNum: "0x13", rawContract: { value: "0x1", address: "0x" + "44".repeat(20) } },
        { hash: hash(5), from: OUTSIDE, to: ME, asset: "ETH", category: "external", blockNum: "0x14", rawContract: { value: "1.5" } },
        { hash: "nope", from: OUTSIDE, to: ME, asset: "ETH", category: "external", blockNum: "0x15", rawContract: { value: "0x1" } },
      ],
      pageKey: "next-page",
    });
    expect(page.items.map((t) => [t.hash, t.asset, t.amount])).toEqual([
      [hash(1), "ETH", parseEther("0.1")],
      [hash(2), "ETH", 1_000_000_000_000n],
      [hash(3), "USDC", 25_000_000n],
    ]);
    expect(page.items[0]!.at?.toISOString()).toBe("2026-10-20T10:00:00.000Z");
    expect(page.pageKey).toBe("next-page");
    expect(page.lastBlock).toBe(0x15n);
  });

  it("adds up several transfers of one asset in one transaction (one history row)", () => {
    const row = { hash: hash(9), from: OUTSIDE, to: ME, asset: "USDC", category: "erc20", blockNum: "0x20", rawContract: { value: "0x64", address: USDC } };
    const page = parseAlchemyTransfers({ transfers: [row, { ...row, from: "0x" + "55".repeat(20) }] });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.amount).toBe(200n);
    expect(parseAlchemyTransfers(undefined)).toEqual({ items: [], pageKey: null, lastBlock: null });
  });

  it("the key turns on the indexer and a Sepolia RPC; the configured RPC still wins", () => {
    vi.stubEnv("ALCHEMY_API_KEY", "");
    vi.stubEnv("BERYVA_SEPOLIA_RPC_URL", "");
    expect(alchemySepoliaUrl()).toBeNull();
    vi.stubEnv("ALCHEMY_API_KEY", "demo_key-123");
    expect(alchemySepoliaUrl()).toBe("https://eth-sepolia.g.alchemy.com/v2/demo_key-123");
    expect(sepoliaRpcUrl()).toBe("https://eth-sepolia.g.alchemy.com/v2/demo_key-123");
    vi.stubEnv("BERYVA_SEPOLIA_RPC_URL", "https://rpc.example/sepolia");
    expect(sepoliaRpcUrl()).toBe("https://rpc.example/sepolia");
    vi.stubEnv("ALCHEMY_API_KEY", "bad key with spaces");
    expect(alchemySepoliaUrl()).toBeNull();
  });
});

describe("history through the indexer", () => {
  let net: FakeNetworks;
  let incoming: IndexedTransfer[];
  let outgoing: IndexedTransfer[];
  const indexer: EvmIndexer = {
    transfers: async (_a, direction) => ({ items: direction === "in" ? incoming : outgoing, pageKey: null, lastBlock: null }),
  };

  beforeEach(() => {
    vi.stubEnv("BERYVA_ENABLED", "true");
    net = new FakeNetworks();
    setSendChainsForTests(net.chains());
    setEvmIndexerForTests(indexer);
    incoming = [];
    outgoing = [];
  });

  it("lists ETH from outside Beryl and notifies its arrival (only for arrivals after the first read)", async () => {
    const ctx = await walletUser(JUNK());
    incoming = [{ hash: hash(1), from: OUTSIDE, to: ME, asset: "ETH", amount: parseEther("0.3"), blockNumber: 990n, at: new Date(Date.now() - 86_400_000) }];
    await scanWallet(ctx.user._id, { force: true });
    expect(await BeryvaTransfer.findOne({ userId: ctx.user._id, hash: hash(1) }).lean()).toMatchObject({ asset: "ETH", direction: "in", amount: parseEther("0.3").toString(), source: "chain", confirmations: 11 });
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment" })).toBe(0);

    incoming.push({ hash: hash(2), from: OUTSIDE, to: ME, asset: "ETH", amount: parseEther("0.05"), blockNumber: 1000n, at: new Date(Date.now() + 1000) });
    await scanWallet(ctx.user._id, { force: true });
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment", detail: /^received\|0\.05\|ETH/ })).toBe(1);
    // Read again: no second row, no second notification.
    await scanWallet(ctx.user._id, { force: true });
    expect(await BeryvaTransfer.countDocuments({ userId: ctx.user._id })).toBe(2);
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment" })).toBe(1);
  });

  it("never overwrites a row made by a send or swap through Beryl (its tracker owns it)", async () => {
    const ctx = await walletUser(JUNK());
    const { Types } = await import("mongoose");
    await BeryvaTransfer.create({
      userId: ctx.user._id,
      network: "sepolia",
      asset: "USDC",
      direction: "in",
      hash: hash(7),
      fromAddress: OUTSIDE,
      toAddress: ME,
      amount: "999",
      status: "pending",
      confirmations: 0,
      sendId: new Types.ObjectId(),
      source: "beryva",
      kind: "swap",
      at: new Date(),
    });
    incoming = [{ hash: hash(7), from: OUTSIDE, to: ME, asset: "USDC", amount: 1000n, blockNumber: 999n, at: new Date() }];
    await scanWallet(ctx.user._id, { force: true });
    expect(await BeryvaTransfer.findOne({ hash: hash(7) }).lean()).toMatchObject({ status: "pending", amount: "999" });
  });

  it("also lists ETH and USDC leaving the wallet outside Beryl, and stores how far it read", async () => {
    const ctx = await walletUser(JUNK());
    outgoing = [{ hash: hash(8), from: ME, to: OUTSIDE, asset: "USDC", amount: 5_000_000n, blockNumber: 995n, at: new Date() }];
    await scanWallet(ctx.user._id, { force: true });
    expect(await BeryvaTransfer.findOne({ userId: ctx.user._id, hash: hash(8) }).lean()).toMatchObject({ direction: "out", asset: "USDC", amount: "5000000" });
    expect((await BeryvaWallet.findOne({ userId: ctx.user._id }).lean())!.scan?.evmIndexBlock).toBe(1000);
  });

  it("a down indexer is named, and what's known is kept", async () => {
    const ctx = await walletUser(JUNK());
    setEvmIndexerForTests({ transfers: async () => Promise.reject(new (await import("@/server/beryva/chain-reader")).ChainUnavailableError()) });
    expect(await scanWallet(ctx.user._id, { force: true })).toEqual({ unavailable: ["sepolia"] });
  });
});

describe("a second provider", () => {
  it("tries endpoints in order; one that failed waits at the back for a while", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const call = async (u: string) => {
      calls.push(u);
      if (u === "a") throw new Error("down");
      return u;
    };
    expect(await withFailover(["a", "b"], call)).toBe("b");
    expect(orderEndpoints(["a", "b"])).toEqual(["b", "a"]);
    expect(await withFailover(["a", "b"], call)).toBe("b");
    expect(calls).toEqual(["a", "b", "b"]);
    vi.advanceTimersByTime(FAILOVER_COOLDOWN_MS + 1);
    expect(orderEndpoints(["a", "b"])).toEqual(["a", "b"]);
  });

  it("never asks a second provider when the first gave a real answer", async () => {
    const calls: string[] = [];
    await expect(
      withFailover(
        ["a", "b"],
        async (u) => {
          calls.push(u);
          throw new BroadcastRejectedError("fee_too_low");
        },
        (e) => e instanceof BroadcastRejectedError
      )
    ).rejects.toBeInstanceOf(BroadcastRejectedError);
    expect(calls).toEqual(["a"]);
  });

  it("Bitcoin: mempool.space then Blockstream by default, and the other way round", () => {
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_URL", "");
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_FALLBACK_URL", "");
    expect(bitcoinEsploraUrls()).toEqual(["https://mempool.space/signet/api", "https://blockstream.info/signet/api"]);
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_URL", "https://blockstream.info/signet/api/");
    expect(bitcoinEsploraUrls()).toEqual(["https://blockstream.info/signet/api", "https://mempool.space/signet/api"]);
  });

  it("Solana: a configured endpoint gets the public devnet endpoint as its fallback in development", () => {
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", "https://devnet.example/rpc");
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", "");
    expect(solanaRpcUrls()).toEqual(["https://devnet.example/rpc", "https://api.devnet.solana.com"]);
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", "https://backup.example/rpc");
    expect(solanaRpcUrls()).toEqual(["https://devnet.example/rpc", "https://backup.example/rpc"]);
  });

  it("a Bitcoin balance comes from Blockstream when mempool.space doesn't answer", async () => {
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_URL", "");
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_FALLBACK_URL", "");
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        if (url.startsWith("https://mempool.space")) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({ chain_stats: { funded_txo_sum: 5000, spent_txo_sum: 1000 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 } }), { status: 200 });
      })
    );
    expect(await multichainReader().btcBalance("tb1qexample")).toBe(4000n);
    expect(asked).toEqual(["https://mempool.space/signet/api/address/tb1qexample", "https://blockstream.info/signet/api/address/tb1qexample"]);
  });

  it("a broadcast the first Esplora refuses isn't sent to the second; one it can't reach is", async () => {
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_URL", "");
    vi.stubEnv("BERYVA_BITCOIN_ESPLORA_FALLBACK_URL", "");
    const asked: string[] = [];
    let mempoolUp = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        if (url.startsWith("https://mempool.space")) {
          if (!mempoolUp) throw new TypeError("fetch failed");
          return new Response("min relay fee not met", { status: 400 });
        }
        return new Response("txid123", { status: 200 });
      })
    );
    await expect(sendChains().btc.broadcast("00")).rejects.toMatchObject({ reason: "fee_too_low" });
    expect(asked).toEqual(["https://mempool.space/signet/api/tx"]);
    mempoolUp = false;
    expect(await sendChains().btc.broadcast("00")).toBe("txid123");
    expect(asked.slice(1)).toEqual(["https://mempool.space/signet/api/tx", "https://blockstream.info/signet/api/tx"]);
  });

  it("both down: the network is named, never an endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(multichainReader().btcBalance("tb1qexample")).rejects.toBeInstanceOf(NetworkUnavailableError);
    await expect(multichainReader().btcBalance("tb1qexample")).rejects.toThrow("Couldn't reach Bitcoin signet. Try again in a minute.");
  });
});

// A live bug: the SOL row said "Couldn't reach Solana devnet" with nothing in the logs to say why.
// Each failed endpoint is now logged with a reason, and never with the URL (it can hold an API key).
describe("why a Solana read failed, in the logs", () => {
  const SOL_ADDRESS = "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX";
  const KEY = "k3yThatMustNeverBeLogged0123456789";
  const PRIMARY = `https://solana-devnet.example/v2/${KEY}`;
  const BACKUP = "https://backup.example/rpc";

  const balanceAnswer = async (init?: RequestInit) => {
    const id = (JSON.parse(String(init?.body ?? "{}")) as { id?: unknown }).id ?? 1;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { context: { slot: 1 }, value: 1234 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c: unknown[]) => c.map(String).join(" "));

  it("a key the provider refuses (HTTP 401) is logged as such, the fallback answers, and the URL never appears", async () => {
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", PRIMARY);
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", BACKUP);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => (String(url).startsWith(PRIMARY) ? new Response("Unauthorized", { status: 401 }) : balanceAnswer(init)))
    );
    expect(await multichainReader().solBalance(SOL_ADDRESS)).toBe(1234n);
    const lines = logged(warn);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("[beryva] solana devnet read failed (endpoint 1 of 2)");
    expect(lines[0]).toContain("HTTP 401");
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).not.toContain("solana-devnet.example");
    warn.mockRestore();
  });

  it("a network failure names its code; with no endpoint left the person sees the usual message", async () => {
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", PRIMARY);
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", BACKUP);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        throw new TypeError(`fetch failed for ${url}`, { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${url}`), { code: "ENOTFOUND" }) });
      })
    );
    await expect(multichainReader().solBalance(SOL_ADDRESS)).rejects.toThrow("Couldn't reach Solana devnet. Try again in a minute.");
    const lines = logged(warn);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("(endpoint 1 of 2)");
    expect(lines[1]).toContain("(endpoint 2 of 2)");
    expect(lines.every((l) => l.includes("ENOTFOUND"))).toBe(true);
    expect(lines.join("\n")).not.toContain(KEY);
    warn.mockRestore();
  });

  it("a wss:// or quoted setting is named as a setting problem, without calling it", async () => {
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", `wss://solana-devnet.example/v2/${KEY}`);
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", BACKUP);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        asked.push(String(url));
        return balanceAnswer(init);
      })
    );
    expect(await multichainReader().solBalance(SOL_ADDRESS)).toBe(1234n);
    expect(asked).toEqual([BACKUP]);
    expect(logged(warn)[0]).toContain("is a wss address; use the https one");

    resetFailoverForTests();
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", `"${PRIMARY}"`);
    expect(await multichainReader().solBalance(SOL_ADDRESS)).toBe(1234n);
    expect(logged(warn)[1]).toContain("isn't a valid URL");
    expect(logged(warn).join("\n")).not.toContain(KEY);
    warn.mockRestore();
  });

  it("in production with no endpoint set, the log says which setting is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", "");
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(multichainReader().solBalance(SOL_ADDRESS)).rejects.toBeInstanceOf(NetworkUnavailableError);
    expect(logged(warn)[0]).toContain("no endpoint set (BERYVA_SOLANA_RPC_URL)");
    warn.mockRestore();
  });

  it("the send path's Solana calls log the same way", async () => {
    vi.stubEnv("BERYVA_SOLANA_RPC_URL", PRIMARY);
    vi.stubEnv("BERYVA_SOLANA_RPC_FALLBACK_URL", BACKUP);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => (String(url).startsWith(PRIMARY) ? new Response("Too many requests", { status: 429 }) : balanceAnswer(init)))
    );
    expect(await sendChains().sol.balance(SOL_ADDRESS)).toBe(1234n);
    const lines = logged(warn);
    expect(lines[0]).toContain("[beryva] solana devnet read failed (endpoint 1 of 2)");
    expect(lines[0]).toContain("HTTP 429");
    expect(lines.join("\n")).not.toContain(KEY);
    warn.mockRestore();
  });
});
