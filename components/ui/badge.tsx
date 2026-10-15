import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Phase D-1: badges (DESIGN_SPEC.md section 8). Status never relies on
 * colour alone: a status badge always carries a word, a count carries the
 * number, and a dot carries an accessible label.
 */

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

const TONE: Record<BadgeTone, string> = {
  neutral: "border-border-control text-text",
  accent: "border-accent-text text-accent-text",
  success: "border-success text-success",
  warning: "border-warning text-warning",
  danger: "border-danger text-danger",
};

interface BadgeProps {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Outlined pill with a word: "Confirmed", "Failed", "Admin", "This device". */
export function Badge({ tone = "neutral", icon, children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-hairline bg-transparent px-2 text-xs font-medium",
        TONE[tone],
        className
      )}
    >
      {icon}
      {children}
    </span>
  );
}

interface CountBadgeProps {
  count: number;
  /** Muted conversations: raised surface with text colour instead of orange. */
  muted?: boolean;
  /** Accessible text, e.g. "3 unread". Defaults to the number. */
  label?: string;
  max?: number;
  className?: string;
}

/** Orange count with dark text, at least 20 px, capped at "99+". Renders nothing for 0. */
export function CountBadge({ count, muted = false, label, max = 99, className }: CountBadgeProps) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-medium leading-none tabular-nums",
        muted ? "bg-surface-raised text-text" : "bg-accent text-on-accent",
        className
      )}
      aria-label={label}
    >
      {count > max ? `${max}+` : count}
    </span>
  );
}

/**
 * A small "something new" dot. In light it uses --accent-text: the orange fill
 * is only 2.8:1 on the light page, under the 3:1 a meaningful mark needs.
 */
export function DotBadge({ label, className }: { label?: string; className?: string }) {
  return (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full bg-accent-text", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
