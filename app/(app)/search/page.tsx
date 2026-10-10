"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SearchX, Search } from "lucide-react";
import { SearchBar } from "@/components/search/search-bar";
import { PersonalProfileResult } from "@/components/profile/personal-profile-result";
import { ChannelProfileCard } from "@/components/profile/channel-profile-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { usePhoneSearch, useUsernameSearch } from "@/hooks/use-search";
import type { SearchQueryKind } from "@/lib/search-query";

export default function SearchPage() {
  const router = useRouter();
  const [activeQuery, setActiveQuery] = useState<{ query: string; kind: SearchQueryKind } | null>(null);

  const phoneSearch = usePhoneSearch();
  const usernameSearch = useUsernameSearch(
    activeQuery?.kind === "username" ? activeQuery.query : "",
    activeQuery?.kind === "username"
  );

  const handleQueryChange = (query: string, kind: SearchQueryKind) => {
    setActiveQuery(query.length > 0 ? { query: query.trim(), kind } : null);
    if (kind === "phone") phoneSearch.mutate(query.trim());
  };

  const isSearching =
    activeQuery?.kind === "phone" ? phoneSearch.isPending : activeQuery?.kind === "username" ? usernameSearch.isFetching : false;

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="mb-4 text-lg font-semibold text-text">Search</h1>
      <SearchBar onQueryChange={handleQueryChange} />

      <div className="mt-4">
        {!activeQuery && (
          <EmptyState
            icon={<Search className="h-8 w-8" aria-hidden="true" />}
            title="Find people on Beryl"
            description="Search by phone number to message someone directly, or by username to find their channel."
          />
        )}

        {activeQuery?.kind === "invalid" && (
          <EmptyState
            title="Keep typing…"
            description="Enter a username (3+ characters) or a phone number starting with +."
          />
        )}

        {isSearching && (
          <div className="flex justify-center py-10">
            <Spinner className="h-6 w-6" />
          </div>
        )}

        {activeQuery?.kind === "phone" && phoneSearch.data && !phoneSearch.isPending && (
          phoneSearch.data.found && phoneSearch.data.profile ? (
            <PersonalProfileResult profile={phoneSearch.data.profile} />
          ) : (
            <EmptyState
              icon={<SearchX className="h-8 w-8" aria-hidden="true" />}
              title="No account found"
              description="No one on Beryl uses this phone number, or they've limited who can find them this way."
            />
          )
        )}

        {activeQuery?.kind === "username" && usernameSearch.data && !usernameSearch.isFetching && (
          usernameSearch.data.found && usernameSearch.data.channelProfile ? (
            <ChannelProfileCard
              channel={usernameSearch.data.channelProfile}
              queryKeyToUpdate={["username-search", activeQuery.query]}
              onMessage={() => router.push(`/chat/new?userId=${usernameSearch.data?.channelProfile?.userId}`)}
            />
          ) : (
            <EmptyState
              icon={<SearchX className="h-8 w-8" aria-hidden="true" />}
              title="No channel found"
              description="No one has a channel with this username yet. People only appear in username search once they set up a channel."
            />
          )
        )}
      </div>
    </div>
  );
}
