import type { Metadata } from "next";
import { AdminUserPage } from "@/components/admin/user-page";

export const metadata: Metadata = { title: "Person" };

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <AdminUserPage userId={userId} />;
}
