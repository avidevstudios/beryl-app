import { cn } from "@/lib/utils";

/**
 * Phase UI: each coin's round mark from the BitKorra designs: the coin's sign
 * in a tinted circle (Ξ ETH, $ USDC, ◎ SOL, ₿ BTC). Decorative: the name is
 * always written next to it.
 */
const GLYPH: Record<string, { sign: string; bg: string; fg: string }> = {
  ETH: { sign: "Ξ", bg: "#1d2a4a", fg: "#a9bcff" },
  USDC: { sign: "$", bg: "#0f2f4d", fg: "#7fc0ff" },
  SOL: { sign: "◎", bg: "#2a1f45", fg: "#cfa6ff" },
  BTC: { sign: "₿", bg: "#3a2a10", fg: "#ffbd5c" },
};

export function CoinGlyph({ symbol, size = 40, square = false, className }: { symbol: string; size?: number; square?: boolean; className?: string }) {
  const g = GLYPH[symbol.toUpperCase()] ?? { sign: symbol.slice(0, 1), bg: "#0a2530", fg: "#CCEDF2" };
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center font-extrabold leading-none", className)}
      style={{ width: size, height: size, borderRadius: square ? Math.round(size * 0.3) : size / 2, background: g.bg, color: g.fg, fontSize: Math.round(size * 0.42) }}
    >
      {g.sign}
    </span>
  );
}

/** "Sepolia", "Devnet", "Signet": the short network word under a coin's name. */
export function shortNetwork(network: string): string {
  if (/sepolia/i.test(network)) return "Sepolia";
  if (/devnet/i.test(network)) return "Devnet";
  if (/signet/i.test(network)) return "Signet";
  return network;
}
