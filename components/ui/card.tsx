import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: "none" | "sm" | "md";
  as?: "div" | "section" | "article";
}

const PADDING = { none: "", sm: "p-3", md: "p-4 sm:p-5" };

/** Phase D-1: a solid surface card: 12 px radius, 0.5 px edge, no heavy shadow. Never glass. */
export function Card({ padding = "md", as: Tag = "div", className, ...props }: CardProps) {
  return <Tag className={cn("rounded-card border-hairline border-border bg-surface", PADDING[padding], className)} {...props} />;
}
