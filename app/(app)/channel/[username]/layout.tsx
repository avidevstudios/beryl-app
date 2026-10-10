import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Channel",
  description: "A channel's profile and videos.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
