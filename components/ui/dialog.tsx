"use client";

import { useEffect, useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { isTopmostTrap, useFocusTrap } from "@/hooks/use-focus-trap";
import { cn } from "@/lib/utils";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  description?: ReactNode;
  /** Glass is for navigation sheets only; never for forms, money or security content. */
  glass?: boolean;
  /** "alertdialog" for confirm steps. */
  role?: "dialog" | "alertdialog";
  className?: string;
}

/**
 * Phase D-1: dialog and sheet in one (DESIGN_SPEC.md section 8): a bottom
 * sheet on phones, centred from 640 px. Backdrop click and Escape close it;
 * focus moves in, stays inside, and returns to the opener on close.
 * Rendered only while open.
 */
export function Dialog({ title, onClose, children, footer, description, glass = false, role = "dialog", className }: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const ref = useFocusTrap<HTMLDivElement>();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTopmostTrap(ref.current)) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, ref]);

  return (
    <div
      className="fixed inset-0 z-sheet flex animate-fade-in items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "flex max-h-[85dvh] w-full animate-sheet-up flex-col rounded-t-xl shadow-overlay focus:outline-none sm:max-h-[80vh] sm:max-w-md sm:rounded-xl",
          "pb-[env(safe-area-inset-bottom)] sm:pb-0",
          glass ? "glass glass-bar" : "border-hairline border-border bg-surface",
          className
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle look on phones; decorative. */}
        <span aria-hidden="true" className="mx-auto mt-2 h-1 w-9 rounded-full bg-border-control sm:hidden" />
        <div className="flex items-center justify-between gap-3 border-b-hairline border-border py-1 pl-gutter pr-2">
          <div className="min-w-0 py-2">
            <h2 id={titleId} className="text-section text-text">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1 text-sm text-text-muted">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Close" showTitle={false} icon={<X className="h-5 w-5" aria-hidden="true" />} onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-gutter">{children}</div>
        {footer && <div className="border-t-hairline border-border px-gutter py-3">{footer}</div>}
      </div>
    </div>
  );
}
