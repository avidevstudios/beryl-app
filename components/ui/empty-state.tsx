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

export function EmptyState({ icon, title, description, action, className, titleAs: Title = "p" }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-12 text-center", className)}>
      {icon && <div className="mb-2 text-text-muted">{icon}</div>}
      <Title className="font-medium text-text">{title}</Title>
      {description && <p className="max-w-xs text-sm text-text-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
