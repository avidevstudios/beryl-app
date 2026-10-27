import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminNames } from "@/components/admin/names";

export const metadata: Metadata = { title: "Names" };

export default function Page() {
  return (
    <Suspense>
      <AdminNames />
    </Suspense>
  );
}
