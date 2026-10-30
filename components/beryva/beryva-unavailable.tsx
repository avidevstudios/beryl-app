import { Wallet } from "lucide-react";

/** Phase I-3: the Wallet tab while Beryva is switched off (BERYVA_ENABLED isn't "true"). */
export function BeryvaUnavailable() {
  return (
    <div className="flex min-h-[70dvh] flex-col items-center justify-center gap-3 px-gutter text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-raised text-text">
        <Wallet className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-title text-text">Wallet</h1>
      <p className="max-w-xs text-text-muted">BitKorra isn&apos;t available right now. Check back later.</p>
    </div>
  );
}
