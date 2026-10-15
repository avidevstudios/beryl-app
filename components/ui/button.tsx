import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Phase D-1: buttons (DESIGN_SPEC.md section 8). One orange primary per
 * screen; everything else is secondary (outlined) or ghost. Text on orange is
 * always dark. Destructive is danger-coloured outline, never a red fill.
 * `buttonVariants` also styles links as buttons.
 */
export const buttonVariants = cva(
  [
    "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded font-medium",
    "transition-colors duration-fast",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
  ],
  {
    variants: {
      variant: {
        primary: "bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-pressed",
        secondary: "border-hairline border-border-control bg-transparent text-text hover:bg-surface-raised active:bg-surface-raised",
        ghost: "bg-transparent text-text hover:bg-surface-raised active:bg-surface-raised",
        link: "bg-transparent px-0 text-accent-text underline-offset-4 hover:underline",
        destructive: "border-hairline border-danger bg-transparent text-danger hover:bg-danger/10 active:bg-danger/15",
        // Before D-1 this was an orange outline; the spec has no orange outline, so it is the secondary style.
        outline: "border-hairline border-border-control bg-transparent text-text hover:bg-surface-raised active:bg-surface-raised",
      },
      size: {
        // 36 px drawn, 44 px tap area.
        sm: "tap-target h-9 px-3 text-sm",
        md: "h-11 px-4 text-sm",
        lg: "h-12 px-6 text-base",
        icon: "h-11 w-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Shows a spinner and this verb ("Sending…") in place of the label, and blocks clicks. */
  loading?: boolean;
  loadingText?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading = false, loadingText, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {loadingText ?? children}
        </>
      ) : (
        children
      )}
    </button>
  )
);
Button.displayName = "Button";
