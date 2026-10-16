import { chainReader, ChainUnavailableError } from "@/server/beryva/chain-reader";
import { multichainReader } from "@/server/beryva/multichain-reader";
import { checkGrant, fail, getWallet, limited, type KeyActor, type LockFailure } from "@/server/beryva/lock/lock.service";
import { formatAmount } from "@/lib/beryva/units";
import { WALLET_ASSETS, WALLET_NETWORKS, addressForAsset, type WalletAddresses, type WalletAssetKey } from "@/lib/beryva/networks";
import { BALANCE_CACHE_SECONDS } from "@/lib/beryva/limits";

/**
 * Phase I-4: the in-app wallet's four assets with their receive addresses
 * and balances, read on the server (cached 15 seconds per asset and
 * address), only for an unlocked session. One network being down doesn't
 * hide the others.
 */
export interface WalletAssetView {
  key: WalletAssetKey;
  symbol: string;
  name: string;
  network: string;
  address: string;
  explorerUrl: string;
  explorerName: string;
  faucets: { name: string; url: string }[];
  ok: boolean;
  /** Base units as a decimal string, when ok. */
  amount: string | null;
  formatted: string | null;
  error: string | null;
}

const cache = new Map<string, { at: number; value: bigint }>();

export function clearAssetCacheForTests() {
  cache.clear();
}

async function readBalance(key: WalletAssetKey, address: string, tokenAddress: string | null): Promise<bigint> {
  const cacheKey = `${key}:${address}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < BALANCE_CACHE_SECONDS * 1000) return hit.value;
  let value: bigint;
  if (key === "SOL") value = await multichainReader().solBalance(address);
  else if (key === "BTC") value = await multichainReader().btcBalance(address);
  else if (tokenAddress) value = await chainReader().tokenBalance(tokenAddress, address);
  else value = await chainReader().nativeBalance(address);
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}

export async function assetViews(addresses: WalletAddresses, withBalances: boolean): Promise<WalletAssetView[]> {
  return Promise.all(
    WALLET_ASSETS.map(async (asset) => {
      const net = WALLET_NETWORKS[asset.network];
      const address = addressForAsset(addresses, asset.key);
      const base = {
        key: asset.key,
        symbol: asset.symbol,
        name: asset.name,
        network: net.name,
        address,
        explorerUrl: net.explorerAddressUrl(address),
        explorerName: net.explorerName,
        faucets: asset.faucets,
      };
      if (!withBalances) return { ...base, ok: true, amount: null, formatted: null, error: null };
      try {
        const amount = await readBalance(asset.key, address, asset.tokenAddress);
        return { ...base, ok: true, amount: amount.toString(), formatted: formatAmount(amount, asset.decimals), error: null };
      } catch (err) {
        const message = err instanceof ChainUnavailableError ? err.message : "Couldn't read this balance. Try again in a minute.";
        return { ...base, ok: false, amount: null, formatted: null, error: message };
      }
    })
  );
}

export async function walletAssets(actor: KeyActor, opts: { balances?: boolean } = {}): Promise<{ ok: true; assets: WalletAssetView[]; checkedAt: string } | LockFailure> {
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked");
  if (opts.balances !== false) {
    const denied = await limited("assets", actor.userId);
    if (denied) return denied;
  }
  const assets = await assetViews(wallet.addresses, opts.balances !== false);
  return { ok: true, assets, checkedAt: new Date().toISOString() };
}
