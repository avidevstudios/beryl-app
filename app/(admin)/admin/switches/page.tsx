import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminSwitches } from "@/components/admin/switches";

export const metadata: Metadata = { title: "Kill switches" };

export default function Page() {
  return (
    <Suspense>
      <AdminSwitches />
    </Suspense>
  );
}
