"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TabItem<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

interface TabsProps<T extends string> {
  /** Accessible name of the tab list. */
  label?: string;
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /**
   * Phase UI (docs/design/new-ui):
   * "chips": round filter pills (selected = pale #CCEDF2 with dark ink, others card-coloured).
   * "segmented": one card bar split in equal parts, the selected part teal (P2P Buy / Sell).
   * "underline": plain tabs, the selected one white with a 2 px teal underline (Explore, Profile).
   * "pills": small text pills, the selected one teal on the page colour (Community Top / Latest).
   */
  variant?: "chips" | "segmented" | "underline" | "pills";
  /** When the tabs switch real panels, ids for aria-controls / <TabPanel>. */
  idBase?: string;
  /** "sm": the small segmented switch (NGN / USD, chart ranges), 30 px drawn with a 44 px tap area. */
  size?: "md" | "sm";
  /** Chips only: "light" (filters, the default) or "accent" (picking a coin in Send, Receive and P2P). */
  tone?: "light" | "accent";
  className?: string;
}

export function tabId(idBase: string, value: string) {
  return `${idBase}-tab-${value}`;
}
export function panelId(idBase: string, value: string) {
  return `${idBase}-panel-${value}`;
}

/**
 * Phase D-1: accessible tabs (WAI-ARIA tabs pattern, automatic
 * activation): one tab stop; Arrow Left / Right (and Up / Down) move and
 * select, Home and End jump to the ends. Also used for filter rows (All /
 * Unread / Groups), where it switches the list below.
 */
export function Tabs<T extends string>({ label, items, value, onChange, variant = "chips", idBase, size = "md", tone = "light", className }: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const enabled = items.filter((i) => !i.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = enabled.findIndex((i) => i.value === value);
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (index + 1) % enabled.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (index - 1 + enabled.length) % enabled.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = enabled.length - 1;
    if (next === null) return;
    e.preventDefault();
    const target = enabled[next];
    if (!target) return;
    onChange(target.value);
    const tabs = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
    tabs.find((el) => el.dataset.value === target.value)?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        variant === "chips" && "flex flex-wrap gap-2",
        variant === "segmented" &&
          (size === "sm"
            ? "inline-grid auto-cols-fr grid-flow-col rounded-2xl border border-line/[0.14] bg-surface p-[3px]"
            : "grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-border bg-surface p-1"),
        variant === "underline" && "flex gap-5 border-b border-border",
        variant === "pills" && "flex flex-wrap gap-2",
        className
      )}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={idBase ? tabId(idBase, item.value) : undefined}
            aria-controls={idBase ? panelId(idBase, item.value) : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            data-value={item.value}
            onClick={() => onChange(item.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
              variant === "chips" &&
                cn(
                  "tap-target h-9 rounded-full px-3.5 text-[13px] font-semibold",
                  selected ? (tone === "accent" ? "bg-accent text-on-accent" : "bg-light text-on-accent") : "border border-line/[0.16] bg-surface text-text hover:bg-surface-raised"
                ),
              variant === "segmented" &&
                cn(
                  size === "sm" ? "tap-target h-[30px] rounded-[13px] px-3 text-xs font-bold" : "h-10 rounded-[18px] px-3 text-sm font-bold",
                  selected ? "bg-accent text-on-accent" : "text-text-muted hover:text-text"
                ),
              variant === "underline" &&
                cn(
                  "-mb-px h-tap border-b-2 px-0.5 text-sm font-semibold",
                  selected ? "border-accent text-text" : "border-transparent text-text-muted hover:text-text"
                ),
              variant === "pills" &&
                cn(
                  "tap-target h-8 rounded-[14px] px-3 text-xs font-semibold",
                  selected ? "bg-bg text-accent-text" : "text-text-muted hover:text-text"
                )
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** The panel for one tab; render only the selected one. */
export function TabPanel({ idBase, value, children, className }: { idBase: string; value: string; children: ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={panelId(idBase, value)} aria-labelledby={tabId(idBase, value)} tabIndex={0} className={className}>
      {children}
    </div>
  );
}
