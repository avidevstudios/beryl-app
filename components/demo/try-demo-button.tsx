"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";

/**
 * Phase DEMO: "Try the demo". Makes a fresh demo account on the server and
 * opens it: no email, wallet or PIN. On BitKorra it lands on the wallet,
 * on Beryl on the chats.
 */
export function TryDemoButton({ variant = "primary", size = "lg", className }: { variant?: "primary" | "secondary"; size?: "md" | "lg"; className?: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    setPending(true);
    try {
      const res = await api.post<{ next: string }>("/api/demo/start", {});
      window.location.assign(res.next);
    } catch (err) {
      setPending(false);
      setError(
        err instanceof ApiError && err.status === 429
          ? "Too many demo accounts were opened from here just now. Try again in an hour."
          : "Couldn't open the demo. Try again in a moment."
      );
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant={variant} size={size} className={className} onClick={() => void start()} loading={pending} loadingText="Opening the demo…">
        <Play className="h-4 w-4" aria-hidden="true" />
        Try the demo
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
