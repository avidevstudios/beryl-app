import { cn } from "@/lib/utils";

/** Phase D-1: a placeholder block. Decorative; wrap a group of them in <SkeletonList> for the "Loading" announcement. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("block animate-shimmer rounded bg-surface", className)} />;
}

/** Skeleton for one list row: 48 px avatar, name and preview lines, time. */
export function SkeletonRow() {
  return (
    <div className="flex h-[72px] items-center gap-3 px-gutter" aria-hidden="true">
      <Skeleton className="h-12 w-12 rounded-full" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-2/5" />
        <Skeleton className="h-3.5 w-3/4" />
      </div>
      <Skeleton className="h-3 w-8" />
    </div>
  );
}

/** Rows of skeletons, announced once to screen readers. */
export function SkeletonList({ rows = 6, label = "Loading", className }: { rows?: number; label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonRow key={i} />
      ))}
    </div>
  );
}
