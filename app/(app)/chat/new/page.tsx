"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { api, ApiError } from "@/lib/api-client";

function CenteredSpinner() {
  return (
    <div className="flex h-[calc(100vh-3.5rem)] items-center justify-center">
      <h1 className="sr-only">New chat</h1>
      <Spinner className="h-6 w-6" />
    </div>
  );
}

function NewChatPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const userId = searchParams.get("userId");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setError("Missing user to message.");
      return;
    }
    let cancelled = false;
    api
      .post<{ chatId: string }>("/api/chats", { userId })
      .then((result) => {
        if (!cancelled) router.replace(`/chat/${result.chatId}`);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Couldn't start this chat.");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, router]);

  if (error) {
    return <EmptyState titleAs="h1" title="Couldn't start chat" description={error} />;
  }

  return <CenteredSpinner />;
}

export default function NewChatPage() {
  return (
    <Suspense fallback={<CenteredSpinner />}>
      <NewChatPageContent />
    </Suspense>
  );
}
