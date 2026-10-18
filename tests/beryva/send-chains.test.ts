import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BroadcastRejectedError, sendChains, setSendChainsForTests } from "@/server/beryva/send/chains";
import { NetworkUnavailableError } from "@/server/beryva/multichain-reader";

// The real network adapters' refusal handling, against answers shaped like
// devnet's and Esplora's (fetch is stubbed; nothing leaves the machine).
//
// Found in I-5's app runs: a SOL send that devnet refused was recorded as
// "the network did not answer" and retried until its blockhash expired. The
// adapter turned the error's context into JSON to search it, and that context
// holds BigInts, so the search itself threw. @solana/kit also strips its
// messages in production builds, so the reason now comes from its error codes.

const SOL_URL = "https://solana.test.invalid";
const BTC_URL = "https://esplora.test.invalid/api";
const WIRE = "AQ==";

/** Devnet's answer to a transaction that fails its simulation (captured 2026-10-18), with `err` swapped in. */
function preflightFailure(err: unknown) {
  return {
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32002,
      message: "Transaction simulation failed",
      data: {
        accounts: null,
        err,
        fee: null,
        innerInstructions: null,
        loadedAccountsDataSize: 0,
        loadedAddresses: null,
        logs: [],
        postBalances: null,
        postTokenBalances: null,
        preBalances: null,
        preTokenBalances: null,
        replacementBlockhash: null,
        returnData: null,
        unitsConsumed: 0,
      },
    },
  };
}

function answer(body: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }))
  );
}

async function solBroadcast(): Promise<string | Error> {
  try {
    return await sendChains().sol.broadcast(WIRE);
  } catch (err) {
    return err as Error;
  }
}

async function btcBroadcast(): Promise<string | Error> {
  try {
    return await sendChains().btc.broadcast("00");
  } catch (err) {
    return err as Error;
  }
}

const reasonOf = (r: string | Error) => (r instanceof BroadcastRejectedError ? r.reason : r instanceof Error ? r.name : r);

beforeEach(() => {
  vi.stubEnv("BERYVA_SOLANA_RPC_URL", SOL_URL);
  vi.stubEnv("BERYVA_BITCOIN_ESPLORA_URL", BTC_URL);
  setSendChainsForTests(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setSendChainsForTests(null);
});

describe("SOL broadcast refusals", () => {
  it.each([
    ["BlockhashNotFound", "expired"],
    ["AccountNotFound", "insufficient_funds"],
    ["InsufficientFundsForFee", "insufficient_funds"],
    [{ InstructionError: [2, { Custom: 1 }] }, "insufficient_funds"],
    [{ InsufficientFundsForRent: { account_index: 1 } }, "rent"],
    [{ InstructionError: [2, "InvalidArgument"] }, "rejected"],
    ["InvalidAccountForFee", "rejected"],
  ])("devnet's %j is a refusal: %s", async (err, reason) => {
    answer(preflightFailure(err));
    const r = await solBroadcast();
    expect(r).toBeInstanceOf(BroadcastRejectedError);
    expect(reasonOf(r)).toBe(reason);
  });

  it("a transaction that's already on the network is not a failure", async () => {
    answer(preflightFailure("AlreadyProcessed"));
    expect(await solBroadcast()).toBe("known");
  });

  it("a bad signature is a refusal", async () => {
    answer({ jsonrpc: "2.0", id: 1, error: { code: -32003, message: "Transaction signature verification failure" } });
    expect(reasonOf(await solBroadcast())).toBe("rejected");
  });

  it("gives the same reasons in a production build (messages stripped)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    answer(preflightFailure("BlockhashNotFound"));
    expect(reasonOf(await solBroadcast())).toBe("expired");
  });

  it("a network that doesn't answer stays retryable", async () => {
    answer("bad gateway", 502);
    expect(await solBroadcast()).toBeInstanceOf(NetworkUnavailableError);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await solBroadcast()).toBeInstanceOf(NetworkUnavailableError);
  });

  it("an accepted transaction returns its signature", async () => {
    const sig = "5".repeat(88);
    answer({ jsonrpc: "2.0", id: 1, result: sig });
    expect(await solBroadcast()).toBe(sig);
  });
});

describe("BTC broadcast refusals (Esplora)", () => {
  it.each([
    ['sendrawtransaction RPC error: {"code":-27,"message":"Transaction already in block chain"}', "known"],
    ['sendrawtransaction RPC error: {"code":-26,"message":"txn-already-known"}', "known"],
    ['sendrawtransaction RPC error: {"code":-25,"message":"bad-txns-inputs-missingorspent"}', "spent"],
    ['sendrawtransaction RPC error: {"code":-26,"message":"txn-mempool-conflict"}', "spent"],
    ['sendrawtransaction RPC error: {"code":-26,"message":"min relay fee not met, 100 < 141"}', "fee_too_low"],
    ['sendrawtransaction RPC error: {"code":-26,"message":"non-mandatory-script-verify-flag"}', "rejected"],
  ])("%s → %s", async (body, expected) => {
    answer(body, 400);
    const r = await btcBroadcast();
    if (expected === "known") expect(r).toBe("known");
    else expect(reasonOf(r)).toBe(expected);
  });

  it("a server error stays retryable", async () => {
    answer("oops", 503);
    expect(await btcBroadcast()).toBeInstanceOf(NetworkUnavailableError);
  });
});
