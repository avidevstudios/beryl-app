"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export type MenuEntry =
  | {
      type?: "item";
      label: string;
      icon?: ReactNode;
      /** A link item (navigates); otherwise `onSelect` runs. */
      href?: string;
      onSelect?: () => void;
      tone?: "default" | "danger";
      disabled?: boolean;
    }
  | { type: "radio"; label: string; checked: boolean; onSelect: () => void; icon?: ReactNode }
  | { type: "label"; label: string }
  | { type: "separator" };

export interface MenuTriggerProps {
  ref: (node: HTMLButtonElement | null) => void;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
  "aria-controls": string | undefined;
}

interface MenuProps {
  /** Accessible name of the menu. */
  label: string;
  entries: MenuEntry[];
  /** Render the trigger and spread the props onto a <button>. */
  trigger: (props: MenuTriggerProps) => ReactNode;
  align?: "start" | "end";
  side?: "bottom" | "top" | "right";
  /** Below 640 px the menu opens as a bottom sheet (DESIGN_SPEC.md section 7). */
  sheetOnMobile?: boolean;
  /** Phase UI: a row of four round icon tiles with the label under each (the chat composer's + panel). */
  tiles?: boolean;
  className?: string;
}

const ITEM_SELECTOR = '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]';

/**
 * Phase D-1: a menu button (WAI-ARIA menu pattern): Enter, Space or Arrow
 * Down opens it on the first item, Arrow Up on the last; arrows, Home and End
 * move; Escape closes and returns focus to the trigger; Tab or an outside
 * click closes it.
 */
export function Menu({ label, entries, trigger, align = "end", side = "bottom", sheetOnMobile = false, tiles = false, className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const focusOnOpen = useRef<"first" | "last">("first");

  const items = useCallback(() => Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []), []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const list = items();
    (focusOnOpen.current === "last" ? list[list.length - 1] : list[0])?.focus();
    const onPointer = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, items, close]);

  const openWith = (where: "first" | "last") => {
    focusOnOpen.current = where;
    setOpen(true);
  };

  const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      openWith("first");
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openWith("last");
    }
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => list[(i + list.length) % list.length]?.focus();
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        move(index + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        move(index < 0 ? list.length - 1 : index - 1);
        break;
      case "Home":
        e.preventDefault();
        move(0);
        break;
      case "End":
        e.preventDefault();
        move(list.length - 1);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  const select = (run?: () => void) => {
    close(true);
    run?.();
  };

  const itemClass = tiles
    ? "flex w-full flex-col items-center gap-1.5 rounded-[14px] py-1 text-[11px] text-text outline-none transition-colors duration-fast hover:bg-surface-raised focus-visible:bg-surface-raised [&>span:first-child]:h-11 [&>span:first-child]:w-11 [&>span:first-child]:rounded-full [&>span:first-child]:bg-accent/12 [&>span:first-child]:text-accent [&>span:last-child]:flex-none"
    : "flex min-h-tap w-full items-center gap-3 rounded px-3 text-left text-sm text-text outline-none transition-colors duration-fast hover:bg-surface-raised focus-visible:bg-surface-raised";

  return (
    <div ref={wrapperRef} className={cn("relative", className)}>
      {trigger({
        ref: (node) => {
          triggerRef.current = node;
        },
        onClick: () => (open ? close(false) : openWith("first")),
        onKeyDown: onTriggerKeyDown,
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
      })}
      {open && (
        <>
          {sheetOnMobile && <div aria-hidden="true" className="fixed inset-0 z-popover bg-bg-deep/75 sm:hidden" onClick={() => close(false)} />}
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            className={cn(
              tiles
                ? "z-popover grid w-[min(350px,calc(100vw-24px))] animate-slide-up grid-cols-4 gap-2.5 rounded-card border border-border bg-surface p-3.5 shadow-overlay"
                : "z-popover flex min-w-56 animate-slide-up flex-col gap-0.5 rounded-lg border-hairline border-border bg-surface p-1.5 shadow-overlay",
              sheetOnMobile
                ? "fixed inset-x-0 bottom-0 rounded-b-none rounded-t-xl p-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:absolute sm:inset-x-auto sm:bottom-auto sm:rounded-lg sm:p-1.5"
                : "absolute",
              side === "bottom" && "sm:top-full sm:mt-2",
              side === "top" && "sm:bottom-full sm:mb-2",
              side === "right" && "sm:bottom-0 sm:left-full sm:ml-2",
              side !== "right" && (align === "end" ? "sm:right-0" : "sm:left-0"),
              !sheetOnMobile && side === "bottom" && "top-full mt-2",
              !sheetOnMobile && side === "top" && "bottom-full mb-2",
              !sheetOnMobile && side === "right" && "bottom-0 left-full ml-2",
              !sheetOnMobile && side !== "right" && (align === "end" ? "right-0" : "left-0")
            )}
          >
            {entries.map((entry, i) => {
              if (entry.type === "separator") return <div key={i} role="separator" className="my-1 h-px bg-border" />;
              if (entry.type === "label")
                return (
                  <div key={i} role="presentation" className="px-3 pb-1 pt-2 text-xs font-medium text-text-muted">
                    {entry.label}
                  </div>
                );
              if (entry.type === "radio")
                return (
                  <button
                    key={i}
                    type="button"
                    role="menuitemradio"
                    aria-checked={entry.checked}
                    tabIndex={-1}
                    className={itemClass}
                    onClick={() => select(entry.onSelect)}
                  >
                    <span className="flex h-5 w-5 items-center justify-center text-text-muted">{entry.icon}</span>
                    <span className="flex-1">{entry.label}</span>
                    {entry.checked && <Check className="h-4 w-4 text-accent-text" aria-hidden="true" />}
                  </button>
                );
              const content = (
                <>
                  {entry.icon && (
                    <span className={cn("flex h-5 w-5 items-center justify-center", entry.tone === "danger" ? "text-danger" : "text-text-muted")}>
                      {entry.icon}
                    </span>
                  )}
                  <span className="flex-1">{entry.label}</span>
                </>
              );
              const cls = cn(itemClass, entry.tone === "danger" && "text-danger", entry.disabled && "cursor-not-allowed opacity-50");
              return entry.href && !entry.disabled ? (
                <Link key={i} href={entry.href} role="menuitem" tabIndex={-1} className={cls} onClick={() => select(entry.onSelect)}>
                  {content}
                </Link>
              ) : (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={entry.disabled || undefined}
                  className={cls}
                  onClick={() => !entry.disabled && select(entry.onSelect)}
                >
                  {content}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
