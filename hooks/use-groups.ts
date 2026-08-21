import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { GroupListPage, GroupInfo, GroupMember } from "@/types/api";

function buildUrl(cursor: string | null | undefined): string {
  if (!cursor) return "/api/groups";
  return `/api/groups?cursor=${encodeURIComponent(cursor)}`;
}

export function useGroups() {
  return useInfiniteQuery({
    queryKey: ["groups"],
    queryFn: ({ pageParam }: { pageParam: string | null }) => api.get<GroupListPage>(buildUrl(pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

export function useGroupInfo(groupId: string) {
  return useQuery({
    queryKey: ["group-info", groupId],
    queryFn: () => api.get<GroupInfo>(`/api/groups/${groupId}`),
    enabled: groupId.length > 0,
  });
}

export function useGroupMembers(groupId: string) {
  return useQuery({
    queryKey: ["group-members", groupId],
    queryFn: () => api.get<{ members: GroupMember[] }>(`/api/groups/${groupId}/members`),
    enabled: groupId.length > 0,
  });
}
