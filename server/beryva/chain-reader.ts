import { createPublicClient, erc20Abi, http, type Address, type Hex } from "viem";
import { sepolia } from "@/lib/beryva/chains";
import { sepoliaRpcUrl } from "@/server/beryva/config";

/**
 * Phase I-3: every blockchain read Beryva makes, on the server only,
 * through the server-only RPC URL. Read-only: no account, no signer.
 * CCIP-read is off so a contract can never make the server fetch an
 * outside URL. Tests swap in a fake with setChainReaderForTests.
 *
 * From Beryva (packages/web3/src/evm/client.ts createEvmPublicClient and
 * wallet/transfer.ts readWalletBalances). Changed: server-side only (no
 * browser relay), a request timeout, and RPC errors become one typed error
 * whose message never includes the RPC URL or its key.
 */
export interface ChainReader {
  nativeBalance(address: string): Promise<bigint>;
  tokenBalance(token: string, owner: string): Promise<bigint>;
  /**
   * Smart-contract wallets (EIP-1271), and wallets not deployed yet
   * (ERC-6492): asks the chain whether this signature is valid for this
   * address. Plain wallets are checked offline before this is called.
   */
  isValidSignature(address: string, message: string, signature: string): Promise<boolean>;
}

/** The RPC didn't answer, or answered with an error. */
export class ChainUnavailableError extends Error {
  constructor() {
    super("Couldn't reach the Sepolia network. Try again in a minute.");
    this.name = "ChainUnavailableError";
  }
}

function viemReader(): ChainReader {
  const url = sepoliaRpcUrl();
  if (!url) {
    const fail = async (): Promise<never> => {
      throw new ChainUnavailableError();
    };
    return { nativeBalance: fail, tokenBalance: fail, isValidSignature: fail };
  }
  const client = createPublicClient({ chain: sepolia, ccipRead: false, transport: http(url, { timeout: 8_000, retryCount: 1 }) });
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch {
      throw new ChainUnavailableError();
    }
  };
  return {
    nativeBalance: (address) => guard(() => client.getBalance({ address: address as Address })),
    tokenBalance: (token, owner) => guard(() => client.readContract({ address: token as Address, abi: erc20Abi, functionName: "balanceOf", args: [owner as Address] })),
    isValidSignature: (address, message, signature) => guard(() => client.verifyMessage({ address: address as Address, message, signature: signature as Hex })),
  };
}

let reader: ChainReader | null = null;

export function chainReader(): ChainReader {
  reader ??= viemReader();
  return reader;
}

/** Tests only: a fake chain. Pass null to go back to the real one. */
export function setChainReaderForTests(fake: ChainReader | null) {
  reader = fake;
}
