import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  /** "h1" when the empty state is the whole page (e.g. "Chat not found"), so the page still has a heading. */
  titleAs?: "h1" | "h2" | "p";
}

/**
 * Phase D-1: the one pattern for empty, error and not-found states
 * (DESIGN_SPEC.md section 8): an icon, a title, one line of text, a verb button.
 */
export function EmptyState({ icon, title, description, action, className, titleAs: Title = "p" }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-12 text-center", className)}>
      {icon && (
        <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-surface-raised text-text [&_svg]:h-6 [&_svg]:w-6">
          {icon}
        </div>
      )}
      <Title className="font-display text-section font-medium text-text">{title}</Title>
      {description && <p className="max-w-xs text-sm text-text-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
