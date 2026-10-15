import { cn } from "@/lib/utils";

/**
 * Phase D-1: Beryl's mark: a plain orange tile with a dark "B"
 * (DESIGN_SPEC.md section 6). The same mark is in the favicon and app icons.
 */
export function LogoTile({ size = 36, className }: { size?: number; className?: string }) {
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
