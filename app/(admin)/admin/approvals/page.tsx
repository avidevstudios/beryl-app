import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminApprovals } from "@/components/admin/approvals";

export const metadata: Metadata = { title: "Approvals" };

export default function Page() {
  return (
    <Suspense>
      <AdminApprovals />
    </Suspense>
  );
}
