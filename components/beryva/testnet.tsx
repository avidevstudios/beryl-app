import { FlaskConical, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** Phase I-3: on every Beryva screen (DESIGN_SPEC.md section 9, rule 1). */
export function TestnetBadge() {
  return (
    <Badge tone="warning" icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}>
      Test network
    </Badge>
  );
}

/** Phase UI: the teal test-network note at the top of the wallet (Main design). */
export function TestnetNotice({ className }: { className?: string }) {
  return (
    <div className={`flex items-start gap-2.5 rounded-md border border-accent/25 bg-accent/8 px-3.5 py-[11px] text-xs leading-[1.45] text-light ${className ?? ""}`}>
      <span aria-hidden="true" className="mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full bg-accent" />
      <p>
        <span className="font-semibold text-text">Test networks only</span>
        <span>: Ethereum Sepolia, Solana devnet and Bitcoin signet. Test ETH, USDC, SOL and BTC have no real value. Never send real funds to these addresses.</span>
      </p>
    </div>
  );
}

/** Phase I-3: Beryl never asks for keys (said plainly wherever wallets appear). */
export function NeverAskForKeys({ className }: { className?: string }) {
  return (
    <p className={className ? `flex items-start gap-2 text-xs leading-relaxed text-text-muted ${className}` : "flex items-start gap-2 text-xs leading-relaxed text-text-muted"}>
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>BitKorra will never ask for your recovery phrase or private key. Anyone who does is trying to steal your wallet.</span>
    </p>
  );
}
