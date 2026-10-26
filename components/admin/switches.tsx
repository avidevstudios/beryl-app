"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, inputClassName } from "@/components/ui/input";
import { PageHeader, QueryState, ReasonDialog, StatusWord, When } from "@/components/admin/parts";
import { useAdminAction, useAdminMe, useAdminQuery } from "@/hooks/admin/use-admin";
import type { SwitchView } from "@/server/admin/switches.service";
import { can, KILL_SWITCH_DEFAULT_MESSAGES } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: kill switches. Pausing works at once and shows people the
 * message on every wallet page; money already moving still settles.
 * Turning one back on needs a second admin.
 */
export function AdminSwitches() {
  const me = useAdminMe();
  const q = useAdminQuery<{ items: SwitchView[] }>("/api/admin/switches");
  const pause = useAdminAction<{ key: string; message: string; reason: string }>((b) => `/api/admin/switches/${b.key}`);
  const resume = useAdminAction<{ key: string; reason: string }>((b) => `/api/admin/switches/${b.key}/resume`);
  const [acting, setActing] = useState<{ s: SwitchView; action: "pause" | "resume" } | null>(null);
  const [message, setMessage] = useState("");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Kill switches" description="Pausing is instant. Turning a feature back on needs a second admin. Money already on its way still settles, and incoming money still lands." />
      <QueryState isLoading={q.isLoading} error={q.error}>
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((s) => (
            <li key={s.key}>
              <Card className={cn("flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between", s.paused && "border-danger")}>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <StatusWord status={s.paused ? "paused" : "ok"} label={s.paused ? "Paused" : "On"} />
                    <span className="font-medium text-text">{s.label}</span>
                  </div>
                  {s.paused && (
                    <>
                      <p className="text-sm text-text">People see: &ldquo;{s.message}&rdquo;</p>
                      <p className="text-xs text-text-muted">
                        Paused by {s.changedBy?.name ?? "an admin"}, <When at={s.changedAt} />
                      </p>
                    </>
                  )}
                </div>
                {s.paused ? (
                  s.resumeRequested ? (
                    <span className="text-sm text-text-muted">Waiting for a second admin to turn it back on.</span>
                  ) : (
                    can(me.data?.role, "switches.resume") && (
                      <Button size="sm" variant="secondary" onClick={() => setActing({ s, action: "resume" })}>
                        Ask to turn back on
                      </Button>
                    )
                  )
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setMessage(KILL_SWITCH_DEFAULT_MESSAGES[s.key]);
                      setActing({ s, action: "pause" });
                    }}
                  >
                    Pause
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {acting && (
        <ReasonDialog
          title={acting.action === "pause" ? `Pause ${acting.s.label.toLowerCase()}?` : `Ask to turn ${acting.s.label.toLowerCase()} back on?`}
          description={acting.action === "pause" ? "It stops at once for everyone." : "This only asks. Another admin has to approve it."}
          confirmLabel={acting.action === "pause" ? "Pause now" : "Ask"}
          destructive={acting.action === "pause"}
          extra={
            acting.action === "pause" && (
              <Field label="What people see" hint="Plain words, under 200 characters.">
                {(p) => <textarea {...p} className={cn(inputClassName, "h-20 py-2")} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={200} />}
              </Field>
            )
          }
          onClose={() => setActing(null)}
          onConfirm={(reason) => (acting.action === "pause" ? pause.mutateAsync({ key: acting.s.key, message, reason }) : resume.mutateAsync({ key: acting.s.key, reason }))}
        />
      )}
    </div>
  );
}
