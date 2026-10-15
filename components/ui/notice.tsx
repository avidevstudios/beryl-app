import type { ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

interface NoticeProps {
  tone?: "info" | "warning";
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Phase D-1: notice and warning boxes (DESIGN_SPEC.md section 8): surface
 * fill, 0.5 px border (--warning for risk warnings), an icon, text in --text.
 * No coloured left-edge stripe.
 */
export function Notice({ tone = "info", title, children, className }: NoticeProps) {
  const Icon = tone === "warning" ? TriangleAlert : Info;
  return (
    <div
      className={cn(
        "flex gap-3 rounded-card border-hairline bg-surface p-3 text-sm text-text",
        tone === "warning" ? "border-warning" : "border-border",
        className
      )}
    >
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", tone === "warning" ? "text-warning" : "text-text-muted")} aria-hidden="true" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
