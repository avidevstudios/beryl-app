"use client";

import { Monitor, Smartphone, Tablet } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SessionInfo } from "@/types/api";

interface SessionsListProps {
  sessions: SessionInfo[];
  onRevoke: (sessionId: string) => void;
  onRevokeOthers: () => void;
  /** The session being signed out right now, or "others". */
  pending?: string | null;
}

const ICONS = { mobile: Smartphone, tablet: Tablet, desktop: Monitor } as const;

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Phase 14 — Settings → Devices: every signed-in session, this one marked. */
export function SessionsList({ sessions, onRevoke, onRevokeOthers, pending }: SessionsListProps) {
  const others = sessions.filter((s) => !s.current);
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {sessions.map((session) => {
          const Icon = ICONS[session.deviceType];
          return (
            <li key={session.sessionId} className="flex items-center gap-3 p-3">
              <Icon className="h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-text">
                  {session.label}
                  {session.current && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">This device</span>}
                </p>
                <p className="text-xs text-text-muted">
                  Signed in {when(session.createdAt)} · Last active {when(session.lastActiveAt)}
                </p>
              </div>
              {!session.current && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onRevoke(session.sessionId)}
                  disabled={Boolean(pending)}
                  aria-label={`Log out ${session.label}`}
                >
                  {pending === session.sessionId ? "Logging out…" : "Log out"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {others.length > 0 ? (
        <Button variant="destructive" onClick={onRevokeOthers} disabled={Boolean(pending)} className="self-start">
          {pending === "others" ? "Logging out…" : "Log out all other devices"}
        </Button>
      ) : (
        <p className="text-sm text-text-muted">You&apos;re not signed in anywhere else.</p>
      )}
    </div>
  );
}
