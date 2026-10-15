"use client";

import { useState } from "react";
import Link from "next/link";
import { Compass, Plus } from "lucide-react";
import { SearchField } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { CommunityRow } from "@/components/community/community-row";
import {
  useCommunitySearch,
  useSuggestedCommunities,
} from "@/hooks/use-communities";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { COMMUNITY_NAME_MAX, COMMUNITY_TOPICS } from "@/lib/community-config";

/** Phase C-2: find communities: search by name, browse by topic, and suggestions. */
export function CommunityDiscover({ intro = false }: { intro?: boolean }) {
  const [search, setSearch] = useState("");
  const [topic, setTopic] = useState<string>("all");
  const q = useDebouncedValue(search.trim(), 300);
  const browsing = q.length > 0 || topic !== "all";
  const results = useCommunitySearch(q, topic === "all" ? null : topic);
  const suggested = useSuggestedCommunities();
  const list = browsing
    ? (results.data?.pages.flatMap((p) => p.items) ?? [])
    : (suggested.data?.items ?? []);
  const loading = browsing ? results.isLoading : suggested.isLoading;

  return (
    <section aria-label="Discover communities" className="flex flex-col">
      {intro && (
        <div className="px-gutter pb-2 pt-4">
          <h2 className="text-section text-text">Find your people</h2>
          <p className="mt-1 text-sm text-text-muted">
            Join communities about the things you care about, or start your own.
          </p>
        </div>
      )}
      <div className="flex flex-col gap-3 px-gutter py-3">
        <SearchField
          label="Search communities"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={COMMUNITY_NAME_MAX}
        />
        <div className="-mx-gutter overflow-x-auto px-gutter [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Tabs
            label="Topics"
            value={topic}
            onChange={setTopic}
            className="flex-nowrap"
            items={[
              { value: "all", label: "All" },
              ...COMMUNITY_TOPICS.map((t) => ({
                value: t.value as string,
                label: t.label,
              })),
            ]}
          />
        </div>
      </div>
      <h3 className="px-gutter pb-1 pt-2 text-sm font-medium text-text-muted">
        {browsing ? "Communities" : "Suggested for you"}
      </h3>
      {loading ? (
        <SkeletonList rows={4} label="Loading communities" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Compass aria-hidden="true" />}
          title={browsing ? "No communities found" : "No communities yet"}
          description={
            browsing
              ? "Try another name or topic, or start one."
              : "Be the first to start one."
          }
          action={
            <Link
              href="/channels/community/new"
              className={buttonVariants({ variant: "secondary" })}
            >
              <Plus className="h-5 w-5" aria-hidden="true" /> Create a community
            </Link>
          }
        />
      ) : (
        <ul aria-label={browsing ? "Communities" : "Suggested communities"}>
          {list.map((c) => (
            <CommunityRow key={c.communityId} community={c} />
          ))}
        </ul>
      )}
      {browsing && results.hasNextPage && (
        <div className="flex justify-center py-4">
          <Button
            variant="ghost"
            onClick={() => void results.fetchNextPage()}
            loading={results.isFetchingNextPage}
            loadingText="Loading…"
          >
            Show more
          </Button>
        </div>
      )}
    </section>
  );
}
