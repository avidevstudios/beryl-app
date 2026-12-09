"use client";

import { Check, CircleAlert, Clock, FlaskConical } from "lucide-react";
import { ActivityIcon } from "@/components/beryva/send/parts";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import type { NairaOpView, NairaProviderInfo, NairaSummaryView } from "@/types/beryva-naira";

/**
 * Phase I-7: pieces shared by the naira screens. Every naira screen says
 * what it runs on until the "real naira" pause point: "Sandbox" for a
 * provider's test environment (Monnify), "Simulated" for Beryva's own
 * simulators (KYC and the crypto desk for now).
 */
const modeWord = (p: NairaProviderInfo) => (p.mode === "sandbox" ? `${p.label} sandbox` : "Simulated");

export function NairaModeBadges({ modes }: { modes: NairaSummaryView["modes"] | null | undefined }) {
  if (!modes) {
    return (
      <Badge tone="warning" icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}>
        Sandbox
      </Badge>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5" aria-label="What naira runs on">
      <Badge tone="warning" icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}>
        Bank: {modeWord(modes.accounts)}
      </Badge>
      <Badge tone="warning">ID checks: {modeWord(modes.kyc)}</Badge>
      <Badge tone="warning">Buy and sell: {modeWord(modes.desk)}</Badge>
    </span>
  );
}

export function NairaSandboxNotice() {
  return (
    <Notice tone="warning" title="No real money">
      Naira in BitKorra runs on a partner&apos;s sandbox and BitKorra&apos;s own simulators. Balances, deposits and bank transfers here are test money: nothing reaches a
      real bank, and nothing you see can be spent anywhere else.
    </Notice>
  );
}

export function NairaStatusBadge({ status }: { status: NairaOpView["status"] }) {
  if (status === "completed") {
    return (
      <Badge tone="success" icon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}>
        Done
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge tone="danger" icon={<CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />}>
        Failed
      </Badge>
    );
  }
  if (status === "cancelled") return <Badge tone="neutral">Cancelled</Badge>;
  if (status === "draft") return <Badge tone="neutral">Not confirmed</Badge>;
  return (
    <Badge tone="neutral" icon={<Clock className="h-3.5 w-3.5" aria-hidden="true" />}>
      In progress
    </Badge>
  );
}

/** Phase UI: the same 40 px circle as every activity row. */
export function NairaDirectionIcon({ direction }: { direction: "in" | "out" }) {
  return <ActivityIcon tone={direction} />;
}

export const KIND_LABEL: Record<NairaOpView["kind"], string> = {
  deposit: "Bank deposit",
  transfer: "BitKorra transfer",
  payout: "Bank transfer",
  buy: "Buy",
  sell: "Sell",
};
