import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminKyc } from "@/components/admin/kyc";

export const metadata: Metadata = { title: "KYC review" };

export default function Page() {
  return (
    <Suspense>
      <AdminKyc />
    </Suspense>
  );
}
