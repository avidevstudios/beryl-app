import { FlaskConical, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";

/** Phase I-3: on every Beryva screen (DESIGN_SPEC.md section 9, rule 1). */
export function TestnetBadge() {
  return (
    <Badge tone="warning" icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}>
      Test network
    </Badge>
  );
}

export function TestnetNotice() {
  return (
    <Notice tone="warning" title="Test networks only">
      BitKorra uses Ethereum Sepolia, Solana devnet and Bitcoin signet. Test ETH, USDC, SOL and BTC have no real money value. Never send real funds to these
      addresses.
    </Notice>
  );
}

/** Phase I-3: Beryl never asks for keys (said plainly wherever wallets appear). */
export function NeverAskForKeys({ className }: { className?: string }) {
  return (
    <p className={className ? `flex items-start gap-2 text-sm text-text-muted ${className}` : "flex items-start gap-2 text-sm text-text-muted"}>
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>BitKorra will never ask for your recovery phrase or private key. Anyone who does is trying to steal your wallet.</span>
    </p>
  );
}
