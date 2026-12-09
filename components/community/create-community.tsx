"use client";

import { useState } from "react";
import Link from "next/link";
import { backButtonClass } from "@/components/ui/top-bar";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import {
  CommunityForm,
  uploadCommunityImages,
  type CommunityFormValues,
} from "@/components/community/community-form";
import { useCreateCommunity } from "@/hooks/use-communities";
import { api, ApiError } from "@/lib/api-client";

/**
 * Phase C-2: start a community. It's created first (images need it to exist
 * for their upload folder), then any banner and avatar are uploaded and saved.
 */
export function CreateCommunity() {
  const router = useRouter();
  const create = useCreateCommunity();
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const submit = async (values: CommunityFormValues) => {
    setError(null);
    setWorking(true);
    try {
      const { community } = await create.mutateAsync({
        name: values.name,
        ...(values.description ? { description: values.description } : {}),
        topic: values.topic,
        rules: values.rules,
        joinType: values.joinType,
      });
      if (values.bannerFile || values.avatarFile) {
        try {
          const images = await uploadCommunityImages(
            community.communityId,
            values,
          );
          await api.patch(`/api/communities/${community.communityId}`, images);
        } catch {
          toast({
            title: "Community created, but the images didn't upload",
            description: "Add them again from Manage, Settings.",
            tone: "error",
          });
        }
      }
      toast({ title: `${community.name} is ready`, tone: "success" });
      router.push(`/channels/c/${community.slug}`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't create the community. Try again.",
      );
      setWorking(false);
    }
  };

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[600px] border-border pb-16 sm:border-x-hairline">
      <div className="sticky top-0 z-raised flex h-14 items-center gap-2 bg-bg px-2">
        <Link
          href="/channels/community"
          aria-label="Back to Community"
          className={backButtonClass}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </Link>
        <h1 className="text-section text-text">Create a community</h1>
      </div>
      <div className="px-gutter py-4">
        <CommunityForm
          submitLabel="Create community"
          pendingLabel="Creating…"
          pending={working}
          error={error}
          onSubmit={(v) => void submit(v)}
          onCancel={() => router.push("/channels/community")}
        />
      </div>
    </div>
  );
}
