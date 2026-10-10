import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Search",
  description: "Find people by username or phone number.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
