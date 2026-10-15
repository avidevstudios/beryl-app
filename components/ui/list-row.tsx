import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ListRowProps {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Top-right: a time or short label (12 px). */
  meta?: ReactNode;
  /** Bottom-right: a count badge or status. */
  trailing?: ReactNode;
  /** An action beside the row (outside the link/button so it is its own tab stop). */
  action?: ReactNode;
  href?: string;
  onClick?: () => void;
  selected?: boolean;
  /** Accessible name for the row when it is a link or button, if the visible text isn't enough. */
  label?: string;
  className?: string;
}

/**
 * Phase D-1: the one base row (DESIGN_SPEC.md section 8): avatar, name
 * 16/500, preview 14 muted, time 12, unread badge; 72 px, 0.5 px divider,
 * selected row on --surface. A link when `href` is set, a button with `onClick`.
 */
export function ListRow({ leading, title, subtitle, meta, trailing, action, href, onClick, selected, label, className }: ListRowProps) {
  const body = (
    <>
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-base font-medium text-text">{title}</span>
          {meta && <span className="shrink-0 text-xs text-text-muted">{meta}</span>}
        </span>
        {(subtitle || trailing) && (
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm text-text-muted">{subtitle}</span>
            {trailing}
          </span>
        )}
      </span>
    </>
  );
  const inner = "flex min-h-[72px] min-w-0 flex-1 items-center gap-3 px-gutter py-3 text-left";
  return (
    <div
      className={cn(
        "flex items-center border-b-hairline border-border transition-colors duration-fast",
        selected ? "bg-surface" : "hover:bg-surface/60",
        className
      )}
    >
      {href ? (
        <Link href={href} className={inner} aria-label={label} aria-current={selected ? "page" : undefined}>
          {body}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={inner} aria-label={label} aria-pressed={selected}>
          {body}
        </button>
      ) : (
        <div className={inner}>{body}</div>
      )}
      {action && <div className="pr-3">{action}</div>}
    </div>
  );
}
