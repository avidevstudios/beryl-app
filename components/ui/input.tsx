import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-10 w-full rounded border border-border bg-surface px-3 text-sm text-text placeholder:text-text-muted",
        "focus-visible:border-primary",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
