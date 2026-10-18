"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { SkeletonList } from "@/components/ui/skeleton";
import { SendForm, type SendFormValues } from "@/components/beryva/send/send-form";
import { SendReview } from "@/components/beryva/send/send-review";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus, useWalletAssets } from "@/hooks/beryva/use-keys";
import { useLinkedWallets } from "@/hooks/beryva/use-beryva";
import { useCancelSend } from "@/hooks/beryva/use-send";
import type { SendView, WalletAssetKeyView } from "@/types/beryva";

/**
 * Phase I-5: send from the Beryva wallet (or a linked wallet): pick the
 * asset, the recipient (an address or a @username, or someone in the chat
 * it started from), the amount (Max leaves room for the fee), then review.
 * Confirming opens the confirm key page, where the Beryva lock is checked
 * for this exact transaction and the key worker signs it.
 *
 * Wallet area rules (DESIGN_SPEC.md section 9): test network badge and
 * lock badge, solid surfaces, no glass.
 */
export interface SendScreenProps {
  asset: WalletAssetKeyView | null;
  chatId: string | null;
  groupId: string | null;
  toUserId: string | null;
  fromWalletId: string | null;
  walletConnectProjectId: string | null;
}

export function SendScreen(props: SendScreenProps) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  const hasWallet = Boolean(keyStatus?.hasWallet);
  const assets = useWalletAssets(Boolean(keyStatus?.unlocked));
  const linked = useLinkedWallets();
  const cancel = useCancelSend();
  useAutoLock(keyStatus?.unlock ?? null);
  const [review, setReview] = useState<SendView | null>(null);
  const [values, setValues] = useState<SendFormValues | null>(null);
  const chat = props.chatId ? { chatId: props.chatId } : props.groupId ? { groupId: props.groupId } : null;
  const backHref = props.chatId ? `/chat/${props.chatId}` : props.groupId ? `/groups/${props.groupId}` : "/wallet";
  const backLabel = chat ? "Chat" : "Wallet";

  const here = useMemo(() => {
    const q = new URLSearchParams();
    if (props.asset) q.set("asset", props.asset.toLowerCase());
    if (props.chatId) q.set("chat", props.chatId);
    if (props.groupId) q.set("group", props.groupId);
    if (props.toUserId) q.set("to", props.toUserId);
    if (props.fromWalletId) q.set("from", props.fromWalletId);
    const s = q.toString();
    return `/wallet/send${s ? `?${s}` : ""}`;
  }, [props.asset, props.chatId, props.groupId, props.toUserId, props.fromWalletId]);

  const locked = Boolean(keyStatus?.hasWallet && !keyStatus.unlocked) || isLockedError(assets.error);
  useEffect(() => {
    if (locked) window.location.replace(unlockPath(here));
  }, [locked, here]);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href={backHref} className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> {backLabel}
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {hasWallet && <LockBadge locked={locked} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">{review ? "Review your send" : chat ? "Send crypto" : "Send"}</h1>

      {status.isLoading || !keyStatus || locked ? (
        <SkeletonList rows={3} label="Loading your wallet" />
      ) : review ? (
        <SendReview
          send={review}
          walletConnectProjectId={props.walletConnectProjectId}
          backHref={backHref}
          onBack={() => {
            cancel.mutate(review.sendId);
            setReview(null);
          }}
        />
      ) : (
        <SendForm
          initial={values}
          defaults={{ asset: props.asset ?? "ETH", toUserId: props.toUserId, fromWalletId: props.fromWalletId }}
          chat={chat}
          hasWallet={hasWallet}
          assets={assets.data?.assets ?? []}
          linkedWallets={linked.data?.wallets ?? []}
          onReviewed={(send, formValues) => {
            setValues(formValues);
            setReview(send);
          }}
        />
      )}
      {!review && <p className="text-sm text-text-muted">Test networks only: nothing sent here has real money value.</p>}
    </div>
  );
}
