import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Phase UI: buttons (docs/design/new-ui/README.md, "Shapes"): fully round,
 * 15 to 16 px / 700. Primary is the teal fill with dark ink; light is the pale
 * #CCEDF2 fill for the second action; secondary is a card-coloured button with
 * a 1 px line; destructive is the soft red of "Sign out".
 * `buttonVariants` also styles links as buttons.
 */
export const buttonVariants = cva(
  [
    "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold",
    "transition-colors duration-fast",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
  ],
  {
    variants: {
      variant: {
        primary: "bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-pressed",
        light: "bg-light text-on-accent hover:bg-white active:bg-light/90",
        secondary: "border border-border-control bg-surface text-text hover:bg-surface-raised active:bg-surface-raised",
        ghost: "bg-transparent text-text hover:bg-surface active:bg-surface-raised",
        link: "bg-transparent px-0 font-semibold text-accent-text underline-offset-4 hover:text-accent-hover hover:underline",
        destructive: "border border-danger/35 bg-danger/10 text-danger hover:bg-danger/15 active:bg-danger/20",
        outline: "border border-border-control bg-surface text-text hover:bg-surface-raised active:bg-surface-raised",
      },
      size: {
        // 36 px drawn, 44 px tap area.
        sm: "tap-target h-9 px-4 text-[13px]",
        md: "h-11 px-5 text-sm",
        lg: "h-[52px] px-6 text-[15px]",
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
