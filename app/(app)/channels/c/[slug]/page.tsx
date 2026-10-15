"use client";

import { use } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { useCommunityBySlug } from "@/hooks/use-communities";
import { CommunityPage } from "@/components/community/community-page";

/** Phase C-2: a community's page (its link). Banned people and unknown links get the same "not available". */
export default function CommunityRoute(props: { params: Promise<{ slug: string }> }) {
  const { slug } = use(props.params);
  const { data, isLoading } = useCommunityBySlug(slug);
  if (isLoading) return <SkeletonList rows={6} label="Loading the community" />;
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
  return <CommunityPage community={data.community} />;
}
