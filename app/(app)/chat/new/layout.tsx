import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "New chat",
  description: "Start a chat with a friend.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
