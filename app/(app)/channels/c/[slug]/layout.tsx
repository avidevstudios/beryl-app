import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Community",
  description: "A community on Beryl.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
