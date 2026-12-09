"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { backButtonClass } from "@/components/ui/top-bar";
import {
  ChevronLeft, Bell,
  BellOff,
  CalendarDays,
  Image as ImageIcon,
  Lock,
  PenSquare,
  Settings2,
  Share,
  Users,
} from "lucide-react";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { JoinButton } from "@/components/community/join-button";
import { CommunityAvatar } from "@/components/community/community-avatar";
import { PostList } from "@/components/community/post-list";
import { PostComposer } from "@/components/community/post-composer";
import { ShareLinkSheet } from "@/components/share/share-link-sheet";
import {
  useCommunityFeed,
  useCommunityMembers,
  useCommunityModerators,
  useMuteCommunity,
} from "@/hooks/use-communities";
import { formatCompactCount } from "@/lib/channel-config";
import type { CommunityItem } from "@/types/api";

type Tab = "top" | "latest" | "media" | "about" | "members";

/** Phase C-2: a community's page, like X Communities. */
export function CommunityPage({ community }: { community: CommunityItem }) {
  const [tab, setTab] = useState<Tab>("top");
  const [composing, setComposing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { viewer } = community;
  const sort = tab === "latest" || tab === "media" ? tab : "top";
  const feed = useCommunityFeed(
    community.communityId,
    sort,
    viewer.canRead && (tab === "top" || tab === "latest" || tab === "media"),
  );

  return (
    <div className="mx-auto flex w-full max-w-[1000px] justify-center">
      <div className="min-h-dvh w-full max-w-[600px] border-border pb-24 sm:border-x-hairline">
        <CommunityHeader
          community={community}
          onShare={() => setSharing(true)}
        />

        {viewer.canRead ? (
          <>
            <div className="sticky top-14 z-raised overflow-x-auto bg-bg [scrollbar-width:none] sm:top-0 [&::-webkit-scrollbar]:hidden">
              <Tabs
                label={`${community.name} sections`}
                variant="underline"
                idBase="community"
                value={tab}
                onChange={setTab}
                className="min-w-max justify-between gap-2 px-gutter"
                items={[
                  { value: "top", label: "Top" },
                  { value: "latest", label: "Latest" },
                  { value: "media", label: "Media" },
                  { value: "about", label: "About" },
                  { value: "members", label: "Members" },
                ]}
              />
            </div>
            <TabPanel
              idBase="community"
              value={tab}
              className="focus:outline-none"
            >
              {tab === "about" ? (
                <CommunityAbout community={community} />
              ) : tab === "members" ? (
                <CommunityMembers community={community} />
              ) : (
                <PostList
                  query={feed}
                  label={`${tab === "top" ? "Top" : tab === "latest" ? "Latest" : "Media"} posts in ${community.name}`}
                  empty={{
                    icon:
                      tab === "media" ? (
                        <ImageIcon aria-hidden="true" />
                      ) : (
                        <PenSquare aria-hidden="true" />
                      ),
                    title:
                      tab === "media"
                        ? "No photos or videos yet"
                        : "No posts yet",
                    description: viewer.canPost
                      ? "Start the conversation."
                      : "Join to post here.",
                    action: viewer.canPost ? (
                      <Button onClick={() => setComposing(true)}>Post</Button>
                    ) : undefined,
                  }}
                />
              )}
            </TabPanel>
          </>
        ) : (
          <div className="border-t-hairline border-border">
            <EmptyState
              icon={<Lock aria-hidden="true" />}
              title={
                viewer.status === "pending"
                  ? "Your request is with the moderators"
                  : "Members only"
              }
              description={
                viewer.status === "pending"
                  ? "You'll get a notification when they approve it."
                  : "Ask to join to see posts and members. The About section is below."
              }
            />
            <CommunityAbout community={community} />
          </div>
        )}
      </div>

      <aside
        aria-label={`About ${community.name}`}
        className="sticky top-0 hidden h-dvh w-[320px] shrink-0 overflow-y-auto p-gutter-lg xl:block"
      >
        <div className="rounded-card border-hairline border-border bg-surface p-4">
          <h2 className="text-section text-text">About</h2>
          {community.description && (
            <p className="mt-2 text-sm text-text">{community.description}</p>
          )}
          {community.rules.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-medium text-text">Rules</h3>
              <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5 text-sm text-text">
                {community.rules.map((r, i) => (
                  <li key={i}>{r.title}</li>
                ))}
              </ol>
            </>
          )}
        </div>
      </aside>

      {/* Phone: a floating Post button for members, above the tab bar. */}
      {viewer.canPost && (
        <Button
          onClick={() => setComposing(true)}
          className="fixed bottom-[calc(100px+env(safe-area-inset-bottom))] right-4 z-raised h-14 w-14 rounded-full p-0 shadow-overlay lg:bottom-8 lg:right-8"
          aria-label={`Post in ${community.name}`}
        >
          <PenSquare className="h-6 w-6" aria-hidden="true" />
        </Button>
      )}
      {composing && (
        <PostComposer
          communityId={community.communityId}
          communityName={community.name}
          onClose={() => setComposing(false)}
        />
      )}
      {sharing && (
        <ShareLinkSheet
          url={`${typeof window !== "undefined" ? window.location.origin : ""}/channels/c/${community.slug}`}
          title={`${community.name} on Beryl`}
          text={community.description}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  );
}

function CommunityHeader({
  community,
  onShare,
}: {
  community: CommunityItem;
  onShare: () => void;
}) {
  const mute = useMuteCommunity(community.communityId);
  const { toast } = useToast();
  const { viewer } = community;
  return (
    <header>
      <div className="flex h-14 items-center gap-2 px-2">
        <Link
          href="/channels/community"
          aria-label="Back to Community"
          className={backButtonClass}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </Link>
        <p className="min-w-0 flex-1 truncate font-medium text-text">
          {community.name}
        </p>
        <IconButton
          label="Share community"
          icon={<Share className="h-5 w-5" aria-hidden="true" />}
          onClick={onShare}
        />
        {viewer.canPost && (
          <IconButton
            label={viewer.muted ? "Unmute community" : "Mute community"}
            icon={
              viewer.muted ? (
                <BellOff className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Bell className="h-5 w-5" aria-hidden="true" />
              )
            }
            onClick={() =>
              mute.mutate(!viewer.muted, {
                onSuccess: () =>
                  toast({
                    title: viewer.muted
                      ? "Back in your Community feed"
                      : "Muted. It won't show in your Community feed.",
                    tone: "success",
                  }),
              })
            }
          />
        )}
      </div>
      {/* Phase UI: the Community design: the community in a card (a banner above it only when one is set). */}
      {community.bannerUrl && (
        <div className="mx-gutter mt-2 aspect-[3/1] overflow-hidden rounded-card bg-surface-raised">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={community.bannerUrl} alt="" className="h-full w-full object-cover" />
        </div>
      )}
      <div className="mx-gutter mt-4 rounded-card border border-border bg-surface p-4">
        <div className="flex items-center gap-3">
          <CommunityAvatar community={community} size={52} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[17px] font-extrabold text-text">{community.name}</h1>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-text-2">{formatCompactCount(community.memberCount)}</span>{" "}
                  {community.memberCount === 1 ? "member" : "members"}
                </span>
              </span>
              <span>· {community.topicLabel}</span>
              {community.joinType === "request" && (
                <span className="inline-flex items-center gap-1">
                  · <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Ask to join
                </span>
              )}
            </p>
          </div>
          <JoinButton community={community} size="sm" />
        </div>
        {community.description && <p className="mt-3 text-[13px] leading-normal text-text-2">{community.description}</p>}
        {viewer.canModerate && (
          <Link href={`/channels/c/${community.slug}/manage`} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "mt-3")}>
            <Settings2 className="h-4 w-4" aria-hidden="true" /> Manage
          </Link>
        )}
      </div>
    </header>
  );
}

export function CommunityAbout({ community }: { community: CommunityItem }) {
  const moderators = useCommunityModerators(
    community.communityId,
    community.viewer.canRead,
  );
  const created = new Date(community.createdAt).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  return (
    <div className="flex flex-col gap-6 px-gutter py-5">
      <section>
        <h2 className="text-section text-text">About</h2>
        <p className="mt-2 text-text">
          {community.description ?? "No description yet."}
        </p>
        <p className="mt-3 flex items-center gap-2 text-sm text-text-muted">
          <CalendarDays className="h-4 w-4" aria-hidden="true" /> Created{" "}
          {created}
        </p>
        <p className="mt-1 flex items-center gap-2 text-sm text-text-muted">
          {community.joinType === "request" ? (
            <Lock className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Users className="h-4 w-4" aria-hidden="true" />
          )}
          {community.joinType === "request"
            ? "Moderators approve new members. Only members see posts."
            : "Anyone can join. Anyone on Beryl can read posts."}
        </p>
      </section>
      <section>
        <h2 className="text-section text-text">Rules</h2>
        {community.rules.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">
            No rules of its own. Beryl&apos;s usual rules apply.
          </p>
        ) : (
          <ol className="mt-2 flex flex-col gap-3">
            {community.rules.map((rule, i) => (
              <li key={i} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-medium text-text">
                  {i + 1}
                </span>
                <div>
                  <p className="font-medium text-text">{rule.title}</p>
                  {rule.details && (
                    <p className="text-sm text-text-muted">{rule.details}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      {community.viewer.canRead && (
        <section>
          <h2 className="text-section text-text">Moderators</h2>
          {moderators.isLoading ? (
            <Spinner className="mt-2 h-5 w-5" label="Loading moderators" />
          ) : (
            <ul className="mt-2 flex flex-col">
              {(moderators.data?.items ?? []).map((m) => (
                <li key={m.userId}>
                  <Link
                    href={`/u/${m.userId}`}
                    className="flex min-h-tap items-center gap-3 rounded py-1.5 hover:bg-surface/60"
                  >
                    <Avatar src={m.avatarUrl} name={m.name} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-text">
                        {m.name}
                      </span>
                      <span className="block truncate text-sm text-text-muted">
                        @{m.username}
                      </span>
                    </span>
                    <Badge tone={m.role === "owner" ? "accent" : "neutral"}>
                      {m.role === "owner" ? "Owner" : "Moderator"}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function CommunityMembers({ community }: { community: CommunityItem }) {
  const members = useCommunityMembers(community.communityId);
  const items = members.data?.pages.flatMap((p) => p.items) ?? [];
  if (members.isLoading)
    return <SkeletonList rows={6} label="Loading members" />;
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Users aria-hidden="true" />}
        title="No members to show"
        description="Members you can see show up here."
      />
    );
  return (
    <>
      <ul aria-label={`Members of ${community.name}`}>
        {items.map((m) => (
          <li key={m.userId} className="border-b-hairline border-border">
            <Link
              href={`/u/${m.userId}`}
              className="flex min-h-[64px] items-center gap-3 px-gutter py-2 hover:bg-surface/60"
            >
              <Avatar src={m.avatarUrl} name={m.name} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-text">
                  {m.name}
                </span>
                <span className="block truncate text-sm text-text-muted">
                  @{m.username}
                </span>
              </span>
              {m.role !== "member" && (
                <Badge tone={m.role === "owner" ? "accent" : "neutral"}>
                  {m.role === "owner" ? "Owner" : "Moderator"}
                </Badge>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {members.hasNextPage && (
        <div className="flex justify-center py-4">
          <Button
            variant="ghost"
            onClick={() => void members.fetchNextPage()}
            loading={members.isFetchingNextPage}
            loadingText="Loading…"
          >
            Show more
          </Button>
        </div>
      )}
    </>
  );
}
