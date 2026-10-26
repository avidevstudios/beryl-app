import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminSongs } from "@/components/admin/songs";

export const metadata: Metadata = { title: "Songs" };

export default function Page() {
  return (
    <Suspense>
      <AdminSongs />
    </Suspense>
  );
}
