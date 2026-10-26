import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminMoney } from "@/components/admin/money";

export const metadata: Metadata = { title: "Money" };

export default function Page() {
  return (
    <Suspense>
      <AdminMoney />
    </Suspense>
  );
}
