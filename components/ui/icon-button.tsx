import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Phase UI: an icon-only button: a 44 x 44 circle (README "Shapes"). `label`
 * is required: it becomes the accessible name (and the tooltip), so no icon
 * button ships unlabelled. "secondary" is the design's card circle with a 1 px
 * line and a pale icon; "ghost" has no fill until hover.
 */
export const iconButtonVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center rounded-full transition-colors duration-fast",
    "disabled:cursor-not-allowed disabled:opacity-50",
  ],
  {
    variants: {
      variant: {
        ghost: "text-light hover:bg-surface hover:text-text",
        secondary: "border border-line/[0.14] bg-surface text-light hover:bg-surface-raised hover:text-text",
        primary: "bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-pressed",
      },
      size: {
        md: "h-11 w-11",
        // 36 px drawn, 44 px tap area.
        sm: "tap-target h-9 w-9",
      },
    },
    defaultVariants: { variant: "ghost", size: "md" },
  }
);

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children">,
    VariantProps<typeof iconButtonVariants> {
  label: string;
  icon: ReactNode;
  /** Shown as a tooltip too (default). Pass false when a visible label is already nearby. */
  showTitle?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, icon, variant, size, className, showTitle = true, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={showTitle ? label : undefined}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    >
      {icon}
    </button>
  )
);
IconButton.displayName = "IconButton";
