import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Phase UI: text input (README): 52 px, radius 16, card fill, 1 px line,
 * muted placeholder, teal edge on focus. `mono` is for addresses and hashes.
 */
export const inputClassName = cn(
  "h-[52px] w-full rounded-input border border-line/[0.16] bg-surface px-4 text-[15px] text-text",
  "placeholder:text-text-muted",
  "transition-colors duration-fast focus-visible:border-accent/45 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/8",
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
      <label htmlFor={id} className="text-[13px] text-text-2">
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

/** Phase UI: 46 px round search field with the search icon on the left (Chats design). */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ label, placeholder, className, trailing, ...props }, ref) => (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-4 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-text-muted" aria-hidden="true" />
      <Input ref={ref} type="search" aria-label={label} placeholder={placeholder ?? label} className="h-[46px] rounded-full border-line/[0.14] pl-11 pr-10 text-sm" {...props} />
      {trailing && <span className="absolute right-3 top-1/2 -translate-y-1/2">{trailing}</span>}
    </div>
  )
);
SearchField.displayName = "SearchField";
