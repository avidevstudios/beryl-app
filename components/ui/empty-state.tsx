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
 * Phase UI: the one pattern for empty, error and not-found states: an icon in
 * a soft teal circle, a title, one line of text, a verb button.
 */
export function EmptyState({ icon, title, description, action, className, titleAs: Title = "p" }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-12 text-center", className)}>
      {icon && (
        <div className="mb-2 flex h-16 w-16 items-center justify-center rounded-[20px] bg-accent/12 text-accent [&_svg]:h-7 [&_svg]:w-7">
          {icon}
        </div>
      )}
      <Title className="text-section text-text">{title}</Title>
      {description && <p className="max-w-xs text-sm leading-relaxed text-text-2">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
