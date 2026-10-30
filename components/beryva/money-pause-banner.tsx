"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { Notice } from "@/components/ui/notice";

interface PausesView {
  pauses: { key: string; message: string }[];
  frozen: boolean;
}

const FROZEN = "Money can't leave your account right now while we check something. Your balance is safe. Contact support if you need help.";

/**
 * Phase A-1: on every wallet page, what Beryl has paused (the admin
 * console's kill switches) and whether this person's money is frozen, in
 * Beryl's own words. Checked every minute.
 */
export function MoneyPauseBanner() {
  const q = useQuery({
    queryKey: ["beryva", "pauses"],
    queryFn: () => api.get<PausesView>("/api/beryva/pauses"),
    refetchInterval: 60_000,
    retry: false,
  });
  const data = q.data;
  if (!data || (data.pauses.length === 0 && !data.frozen)) return null;
  const whole = data.pauses.find((p) => p.key === "money");
  const shown = whole ? [whole] : data.pauses;
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2 px-gutter pt-3" role="status" aria-live="polite">
      {shown.map((p) => (
        <Notice key={p.key} tone="warning" title={whole ? "BitKorra is paused" : "Paused for now"}>
          {p.message}
        </Notice>
      ))}
      {data.frozen && (
        <Notice tone="warning" title="Your money is on hold">
          {FROZEN}
        </Notice>
      )}
    </div>
  );
}
