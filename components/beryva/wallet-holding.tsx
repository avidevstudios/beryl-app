import { Wallet } from "lucide-react";

/**
 * The Wallet tab before phase I-3: a holding screen only. No money code and
 * no balances live here yet. All Beryva code goes in components/beryva/ and
 * the app/(app)/(beryva)/ route group, so it can move to its own subdomain.
 */
export function WalletHolding() {
  return (
    <div className="flex min-h-[70dvh] flex-col items-center justify-center gap-3 px-gutter text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-raised text-text">
        <Wallet className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-title text-text">Wallet</h1>
      <p className="max-w-xs text-text-muted">Your Beryva wallet is being set up. Check back soon.</p>
    </div>
  );
}
