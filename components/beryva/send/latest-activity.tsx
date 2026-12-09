"use client";

import { SkeletonList } from "@/components/ui/skeleton";
import { SectionTitle } from "@/components/ui/top-bar";
import { TransferRow } from "@/components/beryva/send/history-screen";
import { useHistory } from "@/hooks/beryva/use-send";

/** Phase I-5: the wallet screen's latest five transfers, with "See all". Phase UI: one card of rows. */
export function LatestActivity({ enabled }: { enabled: boolean }) {
  const history = useHistory({}, enabled);
  const items = (history.data?.pages[0]?.items ?? []).slice(0, 5);
  return (
    <section aria-labelledby="latest-activity-title" className="flex flex-col">
      <SectionTitle
        id="latest-activity-title"
        action={
          <a href="/wallet/history" className="inline-flex min-h-tap items-center text-[13px] font-semibold text-accent-text hover:text-accent-hover">
            See all
          </a>
        }
      >
        Latest activity
      </SectionTitle>
      {history.isLoading ? (
        <SkeletonList rows={2} label="Loading activity" />
      ) : items.length === 0 ? (
        <p className="card-list py-4 text-sm text-text-muted">No sends or arrivals yet.</p>
      ) : (
        <ul className="card-list">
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
