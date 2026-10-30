import { cn } from "@/lib/utils";
import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * Phase D-1: Beryl's mark: a plain orange tile with a dark "B"
 * (DESIGN_SPEC.md section 6). The same mark is in the favicon and app icons.
 * Phase S-1: BitKorra's mark is the same tile with its own drawn "K" (an
 * upright and two arms that meet at a small square, a coin's edge), so the
 * two apps read as one family. Not a letter from a font: the shape is ours.
 */
export function LogoTile({ size = 36, className, brand = APP_BRAND }: { size?: number; className?: string; brand?: AppBrand }) {
  if (brand === "bitkorra") {
    return (
      <span aria-hidden="true" className={cn("inline-flex shrink-0", className)} style={{ width: size, height: size }}>
        <BitKorraMark size={size} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[22%] bg-accent font-display font-medium leading-none text-on-accent", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.58) }}
    >
      B
    </span>
  );
}

/** Phase S-1: BitKorra's mark as SVG (the same drawing as public/brand/bitkorra/icon.svg). */
export function BitKorraMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="14" fill="#F26B1D" />
      <path d="M20 14h8v36h-8z" fill="#1C1C1E" />
      <path d="M30 32 42 14h9L39 32l12 18h-9z" fill="#1C1C1E" />
      <rect x="27" y="28" width="8" height="8" fill="#F26B1D" />
      <rect x="29" y="30" width="4" height="4" fill="#1C1C1E" />
    </svg>
  );
}
