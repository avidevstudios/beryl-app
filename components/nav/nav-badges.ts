"use client";

import { useUnseenStatusCount } from "@/hooks/use-status";
import { APP_BRAND } from "@/lib/brand";
import type { NavBadge } from "@/components/nav/nav-config";

/** Live values behind the navigation badges (the bell keeps its own count). */
export function useNavBadges(): Record<NavBadge, number> {
  // Phase S-1: Status is a Beryl area; BitKorra never asks for it.
  const unseenStatus = useUnseenStatusCount(APP_BRAND === "beryl").data?.count ?? 0;
  return { "status-unseen": unseenStatus };
}

export function badgeLabel(badge: NavBadge, count: number): string | null {
  if (count <= 0) return null;
  if (badge === "status-unseen") return `${count} with new updates`;
  return null;
}
