import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in or create an account with your email or a wallet.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
