import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminDisputes } from "@/components/admin/disputes";

export const metadata: Metadata = { title: "Disputes" };

export default function Page() {
  return (
    <Suspense>
      <AdminDisputes />
    </Suspense>
  );
}
