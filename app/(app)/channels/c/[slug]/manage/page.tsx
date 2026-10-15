"use client";

import { use } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { useCommunityBySlug } from "@/hooks/use-communities";
import { CommunityManage } from "@/components/community/community-manage";

/** Phase C-2: moderator tools. Non-moderators are told it's not for them; the server refuses them anyway. */
export default function ManageCommunityRoute(props: { params: Promise<{ slug: string }> }) {
  const { slug } = use(props.params);
  const tab = useSearchParams().get("tab") ?? undefined;
  const { data, isLoading } = useCommunityBySlug(slug);
  if (isLoading) return <SkeletonList rows={6} label="Loading" />;
  if (!data)
    return (
      <EmptyState
        titleAs="h1"
        title="This community isn't available"
        description="The link may be wrong, or the community was deleted."
        action={
          <Link href="/channels/community" className={buttonVariants({ variant: "secondary" })}>
            Go to Community
          </Link>
        }
      />
    );
  if (!data.community.viewer.canModerate)
    return (
      <EmptyState
        titleAs="h1"
        title="Only moderators can open this"
        description="Moderator tools are for the community's owner and moderators."
        action={
          <Link href={`/channels/c/${slug}`} className={buttonVariants({ variant: "secondary" })}>
            Back to the community
          </Link>
        }
      />
    );
  return <CommunityManage community={data.community} initialTab={tab} />;
}
