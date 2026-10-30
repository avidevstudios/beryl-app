"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  desktopNotificationsEnabled,
  desktopPermission,
  desktopPromptDismissed,
  dismissDesktopPrompt,
  enableDesktopNotifications,
  setDesktopNotificationsEnabled,
  type DesktopPermission,
} from "@/lib/notifications";
import { BRAND } from "@/lib/brand";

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
            ? "Blocked in your browser settings. Allow notifications for this site to turn them on."
            : `New messages and activity while ${BRAND.name} is in the background. Muted chats stay quiet.`}
        </p>
      </div>
      <Switch
        checked={on}
        label="Desktop notifications"
        disabled={state.permission === "denied"}
        onChange={async () => {
          if (on) setDesktopNotificationsEnabled(false);
          else if (state.permission === "granted") setDesktopNotificationsEnabled(true);
          else await enableDesktopNotifications();
          refresh();
        }}
      />
    </div>
  );
}

/** One-time, dismissible nudge shown in the bell panel — again, permission is only requested on click. */
export function DesktopNotificationsPrompt() {
  const { state, refresh } = useDesktopState();
  if (!state || state.permission !== "default" || state.enabled || state.promptDismissed) return null;

  return (
    <div className="mb-2 rounded-lg border border-hairline border-border bg-bg p-3 text-sm">
      <p className="text-text">Get notified about new activity while {BRAND.name} is in the background?</p>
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
