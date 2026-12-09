"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { backButtonClass } from "@/components/ui/top-bar";
import { useRouter } from "next/navigation";
import {
  ChevronLeft, Ban,
  Check,
  Flag,
  ShieldCheck,
  ShieldOff,
  UserMinus,
  Users,
  X,
} from "lucide-react";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { PostCard } from "@/components/community/post-card";
import {
  CommunityForm,
  uploadCommunityImages,
  type CommunityFormValues,
} from "@/components/community/community-form";
import {
  useAnswerJoinRequest,
  useBanMember,
  useBannedMembers,
  useCommunityMembers,
  useCommunityReports,
  useDeleteCommunity,
  useDismissReports,
  useEscalateReports,
  useJoinRequests,
  useRemoveCommunityPost,
  useRemoveMember,
  useSetModerator,
  useUpdateCommunity,
} from "@/hooks/use-communities";
import { REPORT_REASONS } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import type { CommunityItem, CommunityMemberItem } from "@/types/api";

type Tab = "requests" | "reports" | "members" | "banned" | "settings";

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;
const reasonLabel = (value: string) =>
  REPORT_REASONS.find((r) => r.value === value)?.label ?? value;

/**
 * Phase C-2: moderator tools. Join requests, reported posts, members
 * (remove, ban; the owner also adds and removes moderators), banned people,
 * and for the owner, the community's settings and delete. Every action is
 * checked again on the server.
 */
export function CommunityManage({
  community,
  initialTab,
}: {
  community: CommunityItem;
  initialTab?: string;
}) {
  const isOwner = community.viewer.isOwner;
  const tabs: { value: Tab; label: string }[] = [
    ...(community.joinType === "request"
      ? [{ value: "requests" as const, label: "Requests" }]
      : []),
    { value: "reports", label: "Reports" },
    { value: "members", label: "Members" },
    { value: "banned", label: "Banned" },
    ...(isOwner ? [{ value: "settings" as const, label: "Settings" }] : []),
  ];
  const first =
    tabs.find((t) => t.value === initialTab)?.value ?? tabs[0]!.value;
  const [tab, setTab] = useState<Tab>(first);

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[600px] border-border pb-16 sm:border-x-hairline">
      <div className="sticky top-0 z-raised bg-bg">
        <div className="flex h-14 items-center gap-2 px-2">
          <Link
            href={`/channels/c/${community.slug}`}
            aria-label={`Back to ${community.name}`}
            className={backButtonClass}
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-section text-text">Manage</h1>
            <p className="truncate text-xs text-text-muted">{community.name}</p>
          </div>
        </div>
        <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Tabs
            label="Moderator tools"
            variant="underline"
            idBase="manage"
            value={tab}
            onChange={setTab}
            items={tabs}
            className="min-w-max gap-5 px-gutter"
          />
        </div>
      </div>
      <TabPanel idBase="manage" value={tab} className="focus:outline-none">
        {tab === "requests" && <Requests community={community} />}
        {tab === "reports" && <Reports community={community} />}
        {tab === "members" && <Members community={community} />}
        {tab === "banned" && <Banned community={community} />}
        {tab === "settings" && isOwner && <Settings community={community} />}
      </TabPanel>
    </div>
  );
}

function PersonRow({
  person,
  children,
}: {
  person: CommunityMemberItem;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-b-hairline border-border px-gutter py-3">
      <Link
        href={`/u/${person.userId}`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <Avatar src={person.avatarUrl} name={person.name} size="md" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2 font-medium text-text">
            <span className="truncate">{person.name}</span>
            {person.role !== "member" && person.status === "active" && (
              <Badge tone={person.role === "owner" ? "accent" : "neutral"}>
                {person.role === "owner" ? "Owner" : "Moderator"}
              </Badge>
            )}
          </span>
          <span className="block truncate text-sm text-text-muted">
            @{person.username}
          </span>
        </span>
      </Link>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  );
}

function Requests({ community }: { community: CommunityItem }) {
  const requests = useJoinRequests(community.communityId);
  const answer = useAnswerJoinRequest(community.communityId);
  const { toast } = useToast();
  if (requests.isLoading)
    return <SkeletonList rows={3} label="Loading requests" />;
  const items = requests.data?.items ?? [];
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Users aria-hidden="true" />}
        title="No requests right now"
        description="People who ask to join show up here."
      />
    );
  return (
    <ul aria-label="Join requests">
      {items.map((p) => (
        <PersonRow key={p.userId} person={p}>
          <Button
            size="sm"
            onClick={() =>
              answer.mutate(
                { userId: p.userId, approve: true },
                {
                  onSuccess: () =>
                    toast({ title: `${p.name} is in`, tone: "success" }),
                },
              )
            }
            aria-label={`Approve ${p.name}`}
          >
            <Check className="h-4 w-4" aria-hidden="true" /> Approve
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              answer.mutate(
                { userId: p.userId, approve: false },
                {
                  onSuccess: () =>
                    toast({ title: "Request declined", tone: "success" }),
                },
              )
            }
            aria-label={`Decline ${p.name}`}
          >
            <X className="h-4 w-4" aria-hidden="true" /> Decline
          </Button>
        </PersonRow>
      ))}
    </ul>
  );
}

function Reports({ community }: { community: CommunityItem }) {
  const reports = useCommunityReports(community.communityId);
  const dismiss = useDismissReports(community.communityId);
  const escalate = useEscalateReports(community.communityId);
  const remove = useRemoveCommunityPost();
  const { toast } = useToast();
  const [removing, setRemoving] = useState<string | null>(null);
  if (reports.isLoading)
    return <SkeletonList rows={3} label="Loading reports" />;
  const items = reports.data?.items ?? [];
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Flag aria-hidden="true" />}
        title="No open reports"
        description="Posts members report show up here. You won't see who reported them."
      />
    );
  return (
    <ul aria-label="Reported posts">
      {items.map((r) => (
        <li key={r.post.postId} className="border-b-hairline border-border">
          <div className="px-gutter pt-3">
            <p className="text-sm font-medium text-text">
              {r.reports} {r.reports === 1 ? "report" : "reports"}:{" "}
              {r.reasons
                .map(
                  (x) =>
                    `${reasonLabel(x.reason)}${x.count > 1 ? ` (${x.count})` : ""}`,
                )
                .join(", ")}
            </p>
            {r.details.length > 0 && (
              <ul className="mt-1 flex flex-col gap-1 text-sm text-text-muted">
                {r.details.map((d, i) => (
                  <li key={i}>&ldquo;{d}&rdquo;</li>
                ))}
              </ul>
            )}
          </div>
          <PostCard post={r.post} />
          <div className="flex gap-2 px-gutter pb-3 pt-2">
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setRemoving(r.post.postId)}
            >
              Remove post
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                dismiss.mutate(r.post.postId, {
                  onSuccess: () =>
                    toast({
                      title: "Reports dismissed. The post stays.",
                      tone: "success",
                    }),
                })
              }
            >
              Keep post
            </Button>
            {r.escalated ? (
              <span className="self-center text-sm text-text-muted">
                Sent to Beryl
              </span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                loading={escalate.isPending && escalate.variables === r.post.postId}
                loadingText="Sending…"
                onClick={() =>
                  escalate.mutate(r.post.postId, {
                    onSuccess: () =>
                      toast({
                        title: "Sent to Beryl's moderators",
                        description: "They'll review it. The post stays until then.",
                        tone: "success",
                      }),
                  })
                }
              >
                Send to Beryl
              </Button>
            )}
          </div>
        </li>
      ))}
      {removing && (
        <ConfirmDialog
          title="Remove this post?"
          description="It's removed for everyone and its reports are closed."
          confirmLabel="Remove post"
          pendingLabel="Removing…"
          pending={remove.isPending}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            remove.mutate(removing, {
              onSuccess: () => {
                setRemoving(null);
                toast({ title: "Post removed", tone: "success" });
              },
            })
          }
        />
      )}
    </ul>
  );
}

type MemberAction = {
  kind: "remove" | "ban" | "mod" | "unmod";
  person: CommunityMemberItem;
} | null;

function Members({ community }: { community: CommunityItem }) {
  const members = useCommunityMembers(community.communityId);
  const remove = useRemoveMember(community.communityId);
  const ban = useBanMember(community.communityId);
  const setMod = useSetModerator(community.communityId);
  const { toast } = useToast();
  const [action, setAction] = useState<MemberAction>(null);
  const [error, setError] = useState<string | null>(null);
  const items = members.data?.pages.flatMap((p) => p.items) ?? [];
  const isOwner = community.viewer.isOwner;
  const close = () => {
    setAction(null);
    setError(null);
  };
  if (members.isLoading)
    return <SkeletonList rows={6} label="Loading members" />;

  const run = () => {
    if (!action) return;
    const { kind, person } = action;
    const done = (title: string) => ({
      onSuccess: () => {
        close();
        toast({ title, tone: "success" as const });
      },
      onError: (err: unknown) =>
        setError(errorText(err, "That didn't work. Try again.")),
    });
    if (kind === "remove")
      remove.mutate(person.userId, done(`${person.name} was removed`));
    if (kind === "ban")
      ban.mutate(
        { userId: person.userId, ban: true },
        done(`${person.name} is banned`),
      );
    if (kind === "mod")
      setMod.mutate(
        { userId: person.userId, moderator: true },
        done(`${person.name} is now a moderator`),
      );
    if (kind === "unmod")
      setMod.mutate(
        { userId: person.userId, moderator: false },
        done(`${person.name} is no longer a moderator`),
      );
  };

  return (
    <>
      <ul aria-label="Members">
        {items.map((p) => {
          // Nobody acts on the owner or themselves; only the owner acts on moderators.
          const canAct = p.role !== "owner" && (p.role === "member" || isOwner);
          return (
            <PersonRow key={p.userId} person={p}>
              {isOwner && p.role === "member" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setAction({ kind: "mod", person: p })}
                  aria-label={`Make ${p.name} a moderator`}
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />{" "}
                  <span className="hidden sm:inline">Make moderator</span>
                </Button>
              )}
              {isOwner && p.role === "moderator" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setAction({ kind: "unmod", person: p })}
                  aria-label={`Remove ${p.name} as moderator`}
                >
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />{" "}
                  <span className="hidden sm:inline">Remove moderator</span>
                </Button>
              )}
              {canAct && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setAction({ kind: "remove", person: p })}
                    aria-label={`Remove ${p.name}`}
                  >
                    <UserMinus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger"
                    onClick={() => setAction({ kind: "ban", person: p })}
                    aria-label={`Ban ${p.name}`}
                  >
                    <Ban className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </>
              )}
            </PersonRow>
          );
        })}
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
      {action && (
        <ConfirmDialog
          title={
            action.kind === "remove"
              ? `Remove ${action.person.name}?`
              : action.kind === "ban"
                ? `Ban ${action.person.name}?`
                : action.kind === "mod"
                  ? `Make ${action.person.name} a moderator?`
                  : `Remove ${action.person.name} as moderator?`
          }
          description={
            action.kind === "remove"
              ? "They leave the community and can join again."
              : action.kind === "ban"
                ? "They leave, can't join again or see the community, and their posts here are hidden."
                : action.kind === "mod"
                  ? "Moderators can remove posts, pin a post, handle requests and reports, and remove or ban members."
                  : "They stay a member."
          }
          confirmLabel={
            action.kind === "remove"
              ? "Remove"
              : action.kind === "ban"
                ? "Ban"
                : action.kind === "mod"
                  ? "Make moderator"
                  : "Remove moderator"
          }
          destructive={
            action.kind === "remove" ||
            action.kind === "ban" ||
            action.kind === "unmod"
          }
          pending={remove.isPending || ban.isPending || setMod.isPending}
          error={error}
          onClose={close}
          onConfirm={run}
        />
      )}
    </>
  );
}

function Banned({ community }: { community: CommunityItem }) {
  const banned = useBannedMembers(community.communityId);
  const ban = useBanMember(community.communityId);
  const { toast } = useToast();
  if (banned.isLoading)
    return <SkeletonList rows={3} label="Loading banned people" />;
  const items = banned.data?.items ?? [];
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Ban aria-hidden="true" />}
        title="Nobody is banned"
        description="People you ban can't join or see this community."
      />
    );
  return (
    <ul aria-label="Banned people">
      {items.map((p) => (
        <PersonRow key={p.userId} person={p}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              ban.mutate(
                { userId: p.userId, ban: false },
                {
                  onSuccess: () =>
                    toast({
                      title: `${p.name} can join again`,
                      tone: "success",
                    }),
                },
              )
            }
          >
            Lift ban
          </Button>
        </PersonRow>
      ))}
    </ul>
  );
}

function Settings({ community }: { community: CommunityItem }) {
  const router = useRouter();
  const update = useUpdateCommunity(community.communityId);
  const del = useDeleteCommunity(community.communityId);
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const save = async (values: CommunityFormValues) => {
    setError(null);
    setSaving(true);
    try {
      const images = await uploadCommunityImages(community.communityId, values);
      await update.mutateAsync({
        name: values.name,
        description: values.description ?? "",
        topic: values.topic,
        rules: values.rules,
        joinType: values.joinType,
        ...images,
      });
      toast({ title: "Changes saved", tone: "success" });
    } catch (err) {
      setError(errorText(err, "Couldn't save the changes. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-8 px-gutter py-4">
      <CommunityForm
        initial={community}
        submitLabel="Save changes"
        pendingLabel="Saving…"
        pending={saving}
        error={error}
        onSubmit={(v) => void save(v)}
      />
      <section className="rounded-card border-hairline border-danger p-4">
        <h2 className="text-section text-text">Delete community</h2>
        <p className="mt-1 text-sm text-text-muted">
          Its posts, members, reports and files are deleted for good.
        </p>
        <Button
          variant="destructive"
          className="mt-3"
          onClick={() => setConfirming(true)}
        >
          Delete community
        </Button>
      </section>
      {confirming && (
        <ConfirmDialog
          title={`Delete ${community.name}?`}
          description="Everything in it goes, and it can't be brought back."
          confirmLabel="Delete community"
          pendingLabel="Deleting…"
          pending={del.isPending}
          error={deleteError}
          onClose={() => {
            setConfirming(false);
            setDeleteError(null);
          }}
          onConfirm={() =>
            del.mutate(undefined, {
              onSuccess: () => {
                toast({
                  title: `${community.name} was deleted`,
                  tone: "success",
                });
                router.push("/channels/community");
              },
              onError: (err) =>
                setDeleteError(
                  errorText(err, "Couldn't delete the community. Try again."),
                ),
            })
          }
        />
      )}
    </div>
  );
}
