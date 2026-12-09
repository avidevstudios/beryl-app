import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "Page not found",
  description: "This page doesn't exist.",
};

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <p className="mb-1 text-sm font-semibold text-primary">404</p>
      <h1 className="mb-2 text-2xl font-extrabold text-text">Page not found</h1>
      <p className="mb-6 text-text-muted">This page doesn&apos;t exist or the link is wrong.</p>
      <Link href="/" className={buttonVariants({ variant: "primary" })}>
        Go to {BRAND.name}
      </Link>
    </main>
  );
}
