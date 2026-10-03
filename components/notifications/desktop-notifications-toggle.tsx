"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  desktopNotificationsEnabled,
  desktopPermission,
  desktopPromptDismissed,
  dismissDesktopPrompt,
  enableDesktopNotifications,
  setDesktopNotificationsEnabled,
  type DesktopPermission,
} from "@/lib/notifications";

function useDesktopState() {
  // Read after mount: permission and localStorage only exist in the browser.
  const [state, setState] = useState<{ permission: DesktopPermission; enabled: boolean; promptDismissed: boolean } | null>(null);
  const refresh = () =>
    setState({ permission: desktopPermission(), enabled: desktopNotificationsEnabled(), promptDismissed: desktopPromptDismissed() });
  useEffect(refresh, []);
  return { state, refresh };
}

/**
 * Phase 11 — the opt-in for browser notifications (settings toggle). The
 * permission prompt is only ever triggered by this click, never on load.
 */
export function DesktopNotificationsToggle() {
  const { state, refresh } = useDesktopState();
  if (!state) return null;

  if (state.permission === "unsupported") {
    return <p className="text-sm text-text-muted">This browser doesn&apos;t support desktop notifications.</p>;
  }

  const on = state.enabled && state.permission === "granted";
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="text-sm">
        <p className="font-medium text-text">Desktop notifications</p>
        <p className="text-text-muted">
          {state.permission === "denied"
            ? "Blocked in your browser settings — allow notifications for this site to turn them on."
            : "New messages and activity while Beryl is in the background. Muted chats stay quiet."}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Desktop notifications"
        disabled={state.permission === "denied"}
        onClick={async () => {
          if (on) setDesktopNotificationsEnabled(false);
          else if (state.permission === "granted") setDesktopNotificationsEnabled(true);
          else await enableDesktopNotifications();
          refresh();
        }}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-border"}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

/** One-time, dismissible nudge shown in the bell panel — again, permission is only requested on click. */
export function DesktopNotificationsPrompt() {
  const { state, refresh } = useDesktopState();
  if (!state || state.permission !== "default" || state.enabled || state.promptDismissed) return null;

  return (
    <div className="mb-2 rounded-lg border border-border bg-surface-elevated p-3 text-sm">
      <p className="text-text">Get notified about new messages while Beryl is in the background?</p>
      <div className="mt-2 flex gap-2">
        <Button
          size="sm"
          onClick={async () => {
            await enableDesktopNotifications();
            dismissDesktopPrompt();
            refresh();
          }}
        >
          Turn on
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            dismissDesktopPrompt();
            refresh();
          }}
        >
          Not now
        </Button>
      </div>
    </div>
  );
}
