import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Phase D-1: text input (DESIGN_SPEC.md section 8): 44 px, 8 px radius,
 * surface fill, 0.5 px control border (3:1 against the page), muted placeholder.
 * `mono` is for addresses and hashes.
 */
export const inputClassName = cn(
  "h-11 w-full rounded border-hairline border-border-control bg-surface px-3 text-base text-text sm:text-sm",
  "placeholder:text-text-muted",
  "transition-colors duration-fast focus-visible:border-accent-text",
  "disabled:cursor-not-allowed disabled:opacity-50",
  "aria-[invalid=true]:border-danger"
);

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, mono, ...props }, ref) => (
  <input ref={ref} className={cn(inputClassName, mono && "font-mono", className)} {...props} />
));
Input.displayName = "Input";

interface FieldProps {
  label: ReactNode;
  /** Help text under the input, linked with aria-describedby. */
  hint?: ReactNode;
  /** Shown as role="alert" and marks the input invalid. */
  error?: ReactNode;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode;
  className?: string;
}

/** A visible <label>, the control, then a hint or an error, all wired together. */
export function Field({ label, hint, error, children, className }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-text">
        {label}
      </label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export interface SearchFieldProps extends Omit<InputProps, "type"> {
  /** Accessible name (also used as the placeholder when none is given). */
  label: string;
  trailing?: ReactNode;
}

/** 44 px search field with the search icon on the left. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ label, placeholder, className, trailing, ...props }, ref) => (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted" aria-hidden="true" />
      <Input ref={ref} type="search" aria-label={label} placeholder={placeholder ?? label} className="pl-10 pr-10" {...props} />
      {trailing && <span className="absolute right-3 top-1/2 -translate-y-1/2">{trailing}</span>}
    </div>
  )
);
SearchField.displayName = "SearchField";
