import { monnifyProvider, monnifySettings } from "@/server/beryva/naira/providers/monnify";
import { simulatedBank, simulatedDesk, simulatedKyc } from "@/server/beryva/naira/providers/simulated";
import type { AccountsProvider, CryptoDesk, KycProvider, ProviderInfo } from "@/server/beryva/naira/providers/types";

/**
 * Phase I-7: which provider handles each naira area (owner decisions,
 * 2026-10-23):
 *
 * - Accounts and payouts: Monnify's sandbox when its keys are set
 *   (MONNIFY_API_KEY, MONNIFY_SECRET_KEY, MONNIFY_CONTRACT_CODE),
 *   otherwise the simulated bank. NAIRA_ACCOUNTS_PROVIDER=simulated forces
 *   the simulator.
 * - KYC: simulated (Dojah later).
 * - Crypto to and from naira: simulated (Busha later, after company
 *   registration).
 *
 * A real provider plugs in by implementing its interface
 * (providers/types.ts) and being picked here. Tests swap in fakes with
 * setNairaProvidersForTests.
 */
let overrides: { accounts?: AccountsProvider; kyc?: KycProvider; desk?: CryptoDesk } | null = null;
let cachedAccounts: { key: string; provider: AccountsProvider } | null = null;

export function accountsProvider(): AccountsProvider {
  if (overrides?.accounts) return overrides.accounts;
  const settings = process.env.NAIRA_ACCOUNTS_PROVIDER?.trim() === "simulated" ? null : monnifySettings();
  const key = settings ? `monnify:${settings.apiKey.length}:${settings.contractCode}:${settings.walletAccountNumber ?? ""}` : "simulated";
  if (cachedAccounts?.key !== key) cachedAccounts = { key, provider: settings ? monnifyProvider(settings) : simulatedBank() };
  return cachedAccounts.provider;
}

export function kycProvider(): KycProvider {
  return overrides?.kyc ?? simulatedKyc();
}

export function cryptoDesk(): CryptoDesk {
  return overrides?.desk ?? simulatedDesk();
}

/** What each area runs on, for the "Sandbox" and "Simulated" labels on every naira screen. */
export function nairaModes(): { accounts: ProviderInfo; kyc: ProviderInfo; desk: ProviderInfo } {
  return { accounts: accountsProvider().info, kyc: kycProvider().info, desk: cryptoDesk().info };
}

export function setNairaProvidersForTests(next: { accounts?: AccountsProvider; kyc?: KycProvider; desk?: CryptoDesk } | null): void {
  overrides = next;
}
