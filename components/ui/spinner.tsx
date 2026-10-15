import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin text-text-muted", className)} role="img" aria-label={label} />;
}
