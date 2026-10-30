import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminCreator } from "@/components/admin/creator";

export const metadata: Metadata = { title: "Tips and paid posts" };

export default function Page() {
  return (
    <Suspense>
      <AdminCreator />
    </Suspense>
  );
}
