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
   * "chips": 44 px filter pills (selected = filled neutral, others outlined).
   * "segmented": one bar split in equal parts, like Beryva's Home / Wallet / Payments.
   * "underline": plain tabs with an accent-text underline.
   */
  variant?: "chips" | "segmented" | "underline";
  /** When the tabs switch real panels, ids for aria-controls / <TabPanel>. */
  idBase?: string;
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
export function Tabs<T extends string>({ label, items, value, onChange, variant = "chips", idBase, className }: TabsProps<T>) {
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
        variant === "segmented" && "grid auto-cols-fr grid-flow-col gap-1 rounded-lg border-hairline border-border-control bg-surface p-1",
        variant === "underline" && "flex gap-4 border-b-hairline border-border",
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
              "inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-sm font-medium transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
              variant === "chips" &&
                cn(
                  "h-tap rounded-chip border-hairline px-4",
                  selected ? "border-text bg-text text-bg" : "border-border-control text-text hover:bg-surface-raised"
                ),
              variant === "segmented" &&
                cn("h-10 rounded px-3", selected ? "bg-text text-bg" : "text-text hover:bg-surface-raised"),
              variant === "underline" &&
                cn(
                  "-mb-px h-tap border-b-2 px-1",
                  selected ? "border-accent-text text-accent-text" : "border-transparent text-text-muted hover:text-text"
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
