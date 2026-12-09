"use client";

import { Moon } from "lucide-react";

/**
 * Phase UI: one dark theme for now (docs/design/new-ui/README.md), so this
 * page says which theme is on rather than offering choices. The old glass and
 * grain switch went with the glass and grain.
 */
export function AppearanceSettings() {
  return (
    <div className="card-list">
      <div className="flex min-h-[64px] items-center gap-3 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-accent/10 text-accent" aria-hidden="true">
          <Moon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text">Theme</span>
          <span className="block text-xs text-text-muted">Dark. A light theme isn&apos;t available yet.</span>
        </span>
      </div>
    </div>
  );
}
