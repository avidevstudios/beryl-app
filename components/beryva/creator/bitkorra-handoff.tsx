"use client";

import { ArrowUpRight } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { buttonVariants } from "@/components/ui/button";
import { creatorActionHref, type CreatorAction } from "@/lib/bitkorra-handoff";
import { viaHandoff } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Phase S-1: on Beryl, Tip, "Unlock for X" and "Make this a paid post"
 * continue in BitKorra, in a new tab: the wallet and its lock only live
 * there. Both apps share one database, so the post here updates on its own
 * once the network confirms it.
 */
export function BitKorraHandoff({
  title,
  action,
  target,
  onClose,
}: {
  title: string;
  action: CreatorAction;
  target: { type: string; id: string };
  onClose: () => void;
}) {
  // Phase DEMO: through /api/handoff, so a demo account arrives in BitKorra signed in as itself.
  const href = viaHandoff(creatorActionHref(action, target, typeof window !== "undefined" ? window.location.href : null));
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-text">
          This continues in BitKorra, Beryl&apos;s money app, in a new tab. Your wallet and its lock live there. Sign in with the same email or
          wallet you use here.
        </p>
        <p className="text-sm text-text-muted">When you&apos;re done, come back to this tab. The post updates once the network confirms it.</p>
        <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClose} className={cn(buttonVariants({ variant: "primary" }), "self-start")}>
          Continue in BitKorra <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>
    </Dialog>
  );
}
