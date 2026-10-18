"use client";

import { SkeletonList } from "@/components/ui/skeleton";
import { TransferRow } from "@/components/beryva/send/history-screen";
import { useHistory } from "@/hooks/beryva/use-send";

/** Phase I-5: the wallet screen's latest five transfers, with "See all". */
export function LatestActivity({ enabled }: { enabled: boolean }) {
  const history = useHistory({}, enabled);
  const items = (history.data?.pages[0]?.items ?? []).slice(0, 5);
  return (
    <section aria-labelledby="latest-activity-title" className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <h2 id="latest-activity-title" className="font-medium text-text">
          Latest activity
        </h2>
        <span className="flex-1" />
        <a href="/wallet/history" className="inline-flex min-h-tap items-center px-2 text-sm font-medium text-accent-text hover:underline">
          See all
        </a>
      </div>
      {history.isLoading ? (
        <SkeletonList rows={2} label="Loading activity" />
      ) : items.length === 0 ? (
        <p className="text-sm text-text-muted">No sends or arrivals yet.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((t) => (
            <li key={t.transferId}>
              <TransferRow transfer={t} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
