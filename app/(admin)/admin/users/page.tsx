import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminUsers } from "@/components/admin/users";

export const metadata: Metadata = { title: "People" };

export default function Page() {
  return (
    <Suspense>
      <AdminUsers />
    </Suspense>
  );
}
