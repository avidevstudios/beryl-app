"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bookmark, PenSquare, Plus, Users } from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { SkeletonList } from "@/components/ui/skeleton";
import { ChannelsSectionTabs } from "@/components/community/channels-section-tabs";
import { CommunityDiscover } from "@/components/community/community-discover";
import { CommunityAvatar } from "@/components/community/community-avatar";
import { PostList } from "@/components/community/post-list";
import { PostComposer } from "@/components/community/post-composer";
import {
  useBookmarks,
  useHomeFeed,
  useMyCommunities,
} from "@/hooks/use-communities";
import type { CommunityItem } from "@/types/api";

type View = "feed" | "discover" | "bookmarks";

/**
 * Phase C-2: the Community tab. Feed (posts from my communities, Latest or
 * Top), Discover, and Bookmarks. Someone who hasn't joined any community yet
 * lands on Discover. On wide screens, my communities sit beside the column.
 */
export function CommunityHome() {
  const mine = useMyCommunities();
  const joined = mine.data?.items ?? [];
  const [view, setView] = useState<View | null>(null);
  const [sort, setSort] = useState<"latest" | "top">("latest");
  const [composing, setComposing] = useState(false);
  const current: View =
    view ?? (mine.isSuccess && joined.length === 0 ? "discover" : "feed");
  const feed = useHomeFeed(sort, current === "feed" && joined.length > 0);
  const bookmarks = useBookmarks(current === "bookmarks");

  // Someone who leaves their last community goes back to Discover.
  useEffect(() => {
    if (mine.isSuccess && joined.length === 0 && view === "feed")
      setView("discover");
  }, [mine.isSuccess, joined.length, view]);

  return (
    <div className="mx-auto flex w-full max-w-[1000px] justify-center">
      <div className="min-h-dvh w-full max-w-[600px] border-border sm:border-x-hairline">
        <div className="sticky top-14 z-raised bg-bg sm:top-0">
          <ChannelsSectionTabs />
          <div className="flex items-center justify-between gap-3 px-gutter pt-3">
            <h1 className="text-section text-text sm:text-title">Community</h1>
            <div className="flex items-center gap-2">
              <Link
                href="/channels/community/new"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Create
              </Link>
              {joined.length > 0 && (
                <Button size="sm" onClick={() => setComposing(true)}>
                  <PenSquare className="h-4 w-4" aria-hidden="true" /> Post
                </Button>
              )}
            </div>
          </div>
          <Tabs
            label="Community"
            variant="underline"
            value={current}
            onChange={setView}
            className="mt-2 justify-around px-gutter"
            items={[
              { value: "feed", label: "Feed" },
              { value: "discover", label: "Discover" },
              { value: "bookmarks", label: "Bookmarks" },
            ]}
          />
        </div>

        {mine.isLoading ? (
          <SkeletonList rows={5} label="Loading your communities" />
        ) : current === "discover" ? (
          <CommunityDiscover intro={joined.length === 0} />
        ) : current === "bookmarks" ? (
          <PostList
            query={bookmarks}
            showCommunity
            label="Your bookmarks"
            empty={{
              icon: <Bookmark aria-hidden="true" />,
              title: "No bookmarks yet",
              description:
                "Save posts with the bookmark button to find them here. Only you can see them.",
            }}
          />
        ) : (
          <>
            <Tabs
              label="Sort the feed"
              value={sort}
              onChange={setSort}
              className="px-gutter py-3"
              items={[
                { value: "latest", label: "Latest" },
                { value: "top", label: "Top" },
              ]}
            />
            <PostList
              query={feed}
              showCommunity
              label={
                sort === "top"
                  ? "Top posts from your communities"
                  : "Latest posts from your communities"
              }
              empty={{
                icon: <Users aria-hidden="true" />,
                title: "Nothing new yet",
                description:
                  "Posts from your communities show up here. Start one off, or find more communities.",
                action: (
                  <Button
                    variant="secondary"
                    onClick={() => setView("discover")}
                  >
                    Find communities
                  </Button>
                ),
              }}
            />
          </>
        )}
      </div>

      {/* Wide screens: my communities beside the column, like X. */}
      <aside
        aria-label="Your communities"
        className="sticky top-0 hidden h-dvh w-[320px] shrink-0 flex-col gap-3 overflow-y-auto p-gutter-lg xl:flex"
      >
        <YourCommunities communities={joined} loading={mine.isLoading} />
      </aside>

      {composing && joined.length > 0 && (
        <PostComposer
          communityId={joined[0]!.communityId}
          communityName={joined[0]!.name}
          choices={joined.map((c) => ({
            communityId: c.communityId,
            name: c.name,
          }))}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  );
}

function YourCommunities({
  communities,
  loading,
}: {
  communities: CommunityItem[];
  loading: boolean;
}) {
  return (
    <div className="rounded-card border-hairline border-border bg-surface p-4">
      <h2 className="text-section text-text">Your communities</h2>
      {loading ? null : communities.length === 0 ? (
        <p className="mt-2 text-sm text-text-muted">
          You haven&apos;t joined any yet.
        </p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {communities.map((c) => (
            <li key={c.communityId}>
              <Link
                href={`/channels/c/${c.slug}`}
                className="flex min-h-tap items-center gap-3 rounded px-1 py-1.5 hover:bg-surface-raised"
              >
                <CommunityAvatar community={c} size={36} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
                  {c.name}
                </span>
                {c.viewer.muted && (
                  <span className="text-xs text-text-muted">Muted</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
