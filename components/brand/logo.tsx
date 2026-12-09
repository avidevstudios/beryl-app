import { cn } from "@/lib/utils";
import { APP_BRAND, BRANDS, type AppBrand } from "@/lib/brand";

/**
 * Phase UI: both brands share one mark (docs/design/new-ui): a teal #00F0D0
 * tile, radius about 30 percent, with the brand's letter in dark ink, Inter
 * 800: "B" for Beryl, "K" for BitKorra. The same tile is in the favicons, app
 * icons and share images (scripts/brand-assets.ts).
 */
export function LogoTile({ size = 36, className, brand = APP_BRAND }: { size?: number; className?: string; brand?: AppBrand }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center bg-accent font-extrabold leading-none text-on-accent", className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.31), fontSize: Math.round(size * 0.56) }}
    >
      {BRANDS[brand].mark}
    </span>
  );
}

/** Kept for older imports: BitKorra's tile. */
export function BitKorraMark({ size = 36 }: { size?: number }) {
  return <LogoTile size={size} brand="bitkorra" />;
}

/**
 * The lowercase word mark with a teal full stop ("beryl.", "bitkorra."), as in
 * the designs. Screen readers hear the brand name as written ("BitKorra").
 */
export function Wordmark({ brand = APP_BRAND, className }: { brand?: AppBrand; className?: string }) {
  const name = BRANDS[brand].name;
  return (
    <span className={cn("text-xl font-bold tracking-[-0.3px] text-text", className)}>
      <span aria-hidden="true">
        {name.toLowerCase()}
        <span className="text-accent">.</span>
      </span>
      <span className="sr-only">{name}</span>
    </span>
  );
}
