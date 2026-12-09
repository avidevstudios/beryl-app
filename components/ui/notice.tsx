import type { ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

interface NoticeProps {
  /** info: a quiet card note; accent: the teal test-network note; warning: the amber caution note. */
  tone?: "info" | "accent" | "warning";
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

const TONE = {
  info: "border-line/10 bg-surface/70 text-text-2",
  accent: "border-accent/25 bg-accent/8 text-light",
  warning: "border-warning/30 bg-warning/8 text-[#ffdca6]",
};

/**
 * Phase UI: notes (README tokens; Setup, P2POrder and Receive designs): a
 * radius 14 box with a 1 px line, a small icon and 12 px text. Never a
 * coloured left-edge stripe.
 */
export function Notice({ tone = "info", title, children, className }: NoticeProps) {
  const Icon = tone === "warning" ? TriangleAlert : Info;
  return (
    <div className={cn("flex gap-2.5 rounded-md border px-3.5 py-3 text-xs leading-relaxed", TONE[tone], className)}>
      <Icon
        className={cn("mt-px h-4 w-4 shrink-0", tone === "warning" ? "text-warning" : tone === "accent" ? "text-accent" : "text-text-muted")}
        aria-hidden="true"
      />
      <div className="min-w-0">
        {title && <p className="font-semibold text-text">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
