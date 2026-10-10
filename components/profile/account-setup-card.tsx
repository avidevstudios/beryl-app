"use client";

import { useState } from "react";
import Link from "next/link";
import { Phone, Tv } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PhoneVerificationForm } from "@/components/onboarding/phone-verification-form";
import { ChannelSetupForm } from "@/components/onboarding/channel-setup-form";
import { maskPhoneNumber } from "@/lib/phone";
import type { MeResponse } from "@/types/api";

interface AccountSetupCardProps {
  me: MeResponse;
}

/**
 * Phase 8 — shown on your OWN /u/[userId] page: add/change a verified
 * phone number and set up a channel later if you skipped them during
 * onboarding. Reuses the onboarding forms.
 */
export function AccountSetupCard({ me }: AccountSetupCardProps) {
  const [open, setOpen] = useState<"phone" | "channel" | null>(null);
  const { user, channelProfile } = me;

  return (
    <div className="mt-6 w-full rounded-xl border border-border bg-surface p-4 text-left">
      <h2 className="mb-3 text-sm font-medium text-text-muted">Your account</h2>

      <div className="flex items-center justify-between gap-3 py-2">
        <div className="flex items-center gap-3">
          <Phone className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-text">Phone number</p>
            <p className="text-xs text-text-muted">
              {user.phoneVerified && user.phoneNumber ? `Verified · ${maskPhoneNumber(user.phoneNumber)}` : "Not added"}
            </p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(open === "phone" ? null : "phone")}>
          {open === "phone" ? "Cancel" : user.phoneVerified ? "Change" : "Add"}
        </Button>
      </div>
      {open === "phone" && (
        <div className="pb-3 pl-7">
          <PhoneVerificationForm onVerified={() => setOpen(null)} />
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-border py-2">
        <div className="flex items-center gap-3">
          <Tv className="h-4 w-4 text-text-muted" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-text">Channel profile</p>
            <p className="text-xs text-text-muted">
              {channelProfile ? `@${channelProfile.username} · findable by username` : "Not set up. People can't find you by username yet"}
            </p>
          </div>
        </div>
        {channelProfile ? (
          <Link href={`/channel/${channelProfile.username}`} className="text-sm text-primary hover:underline">
            View
          </Link>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setOpen(open === "channel" ? null : "channel")}>
            {open === "channel" ? "Cancel" : "Set up"}
          </Button>
        )}
      </div>
      {open === "channel" && !channelProfile && (
        <div className="pb-3 pl-7">
          <ChannelSetupForm
            defaultUsername={user.username}
            defaultDisplayName={user.name}
            avatarUrl={user.avatarUrl}
            onCreated={() => setOpen(null)}
          />
        </div>
      )}
    </div>
  );
}
