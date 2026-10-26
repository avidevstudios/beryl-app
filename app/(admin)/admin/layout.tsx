import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/server/lib/session";
import { activeAdmin } from "@/server/admin/auth.service";
import { AdminShell } from "@/components/admin/shell";

/**
 * Phase A-1: the admin console. Its own route group and layout, outside
 * Beryl's app shell, so it can move to its own subdomain later. Signed out:
 * the normal sign-in. Signed in but not an admin: a plain 404, as if the
 * console didn't exist. middleware.ts gives it a strict CSP and noindex;
 * every API call checks the role again on the server.
 */
export const metadata: Metadata = {
  title: { default: "Admin", template: "%s | Beryl admin" },
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (!(await activeAdmin(session.userId))) notFound();
  return <AdminShell>{children}</AdminShell>;
}
