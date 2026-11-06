"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BRAND } from "@/lib/brand";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastTone = "info" | "success" | "error";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Milliseconds before it goes away on its own. Errors stay until dismissed by default. */
  duration?: number | null;
}

interface ToastItem extends Required<Pick<ToastInput, "title" | "tone">> {
  id: number;
  description?: string;
  duration: number | null;
}

interface ToastContextValue {
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const DEFAULT_DURATION_MS = 5000;
const MAX_VISIBLE = 3;

/**
 * Phase D-1: short confirmations ("Link copied") that don't belong inline.
 * Inline messages stay the main pattern (docs/DESIGN_BRIEF.md section 3);
 * nothing used a toast before D-1. Announced politely (errors assertively),
 * pausable by hovering or focusing, and dismissible with the close button.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);

  const toast = useCallback((input: ToastInput) => {
    const id = nextId.current++;
    const tone = input.tone ?? "info";
    const duration = input.duration !== undefined ? input.duration : tone === "error" ? null : DEFAULT_DURATION_MS;
    setItems((list) => [...list, { id, title: input.title, description: input.description, tone, duration }].slice(-MAX_VISIBLE));
    return id;
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-label={`Notifications from ${BRAND.name}`}
        role="region"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-toast flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:px-6"
      >
        {items.map((item) => (
          <Toast key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const ICON: Record<ToastTone, typeof Info> = { info: Info, success: CircleCheck, error: CircleAlert };
const ICON_CLASS: Record<ToastTone, string> = { info: "text-text-muted", success: "text-success", error: "text-danger" };

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const [paused, setPaused] = useState(false);
  const Icon = ICON[item.tone];

  useEffect(() => {
    if (item.duration === null || paused) return;
    const timer = window.setTimeout(onDismiss, item.duration);
    return () => window.clearTimeout(timer);
  }, [item.duration, paused, onDismiss]);

  return (
    <div
      role={item.tone === "error" ? "alert" : "status"}
      aria-live={item.tone === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "pointer-events-auto flex w-full max-w-sm animate-slide-up items-start gap-3 rounded-lg border-hairline bg-surface py-2 pl-3 pr-1 text-sm text-text shadow-overlay",
        item.tone === "error" ? "border-danger" : "border-border"
      )}
    >
      <Icon className={cn("mt-2.5 h-5 w-5 shrink-0", ICON_CLASS[item.tone])} aria-hidden="true" />
      <div className="min-w-0 flex-1 py-2">
        <p className="font-medium">{item.title}</p>
        {item.description && <p className="text-text-muted">{item.description}</p>}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface-raised hover:text-text"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider.");
  return ctx;
}
