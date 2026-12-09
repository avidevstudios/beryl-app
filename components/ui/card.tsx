import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: "none" | "sm" | "md";
  as?: "div" | "section" | "article";
}

const PADDING = { none: "", sm: "p-3", md: "p-4" };

/** Phase UI: a flat card: #0E2128, 1 px card line, radius 20, no shadow (README "Shapes"). */
export function Card({ padding = "md", as: Tag = "div", className, ...props }: CardProps) {
  return <Tag className={cn("rounded-card border border-border bg-surface", PADDING[padding], className)} {...props} />;
}
