"use client";

import { use } from "react";
import { PostThread } from "@/components/community/post-thread";

/** Phase C-2: a community post on its own page, with its reply thread. */
export default function CommunityPostRoute(props: { params: Promise<{ slug: string; postId: string }> }) {
  const { slug, postId } = use(props.params);
  return <PostThread slug={slug} postId={postId} />;
}
