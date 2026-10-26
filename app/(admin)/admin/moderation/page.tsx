import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminModeration } from "@/components/admin/moderation";

export const metadata: Metadata = { title: "Moderation" };

export default function Page() {
  return (
    <Suspense>
      <AdminModeration />
    </Suspense>
  );
}
