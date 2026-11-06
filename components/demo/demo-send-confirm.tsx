"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { CopyableCode, IRREVERSIBLE, PersonLine, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { api, ApiError } from "@/lib/api-client";
import { afterConfirmPath } from "@/lib/beryva/after-confirm";
import type { SendView } from "@/types/beryva";

/**
 * Phase DEMO: the confirm step for a demo account. Real wallets confirm on
 * a key page with their PIN or passkey; a demo wallet belongs to the demo
 * pool, so the server signs it (within the demo's caps) once the person
 * presses Confirm. Same review rows, same "can't be reversed" warning.
 */
function actionLabel(send: SendView): string {
  if (send.kind === "swap") return "Swap";
  if (send.kind === "approve") return "Let BitKorra Swap use your USDC";
  if (send.kind === "name") return "Change your name";
  if (send.kind === "creator") return send.creator?.action === "buy" ? "Unlock a paid post" : send.creator?.action === "tip" ? "Tip" : "Creator step";
  return "Send";
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function DemoSendConfirm({ sendId }: { sendId: string }) {
  const [send, setSend] = useState<SendView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<SendView | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get<{ send: SendView }>(`/api/beryva/sends/${sendId}`)
      .then((r) => {
        if (!live) return;
        // Already confirmed (a reload): straight on to where it goes next.
        if (r.send.status !== "draft") window.location.replace(afterConfirmPath(r.send));
        else setSend(r.send);
      })
      .catch((err) => live && setLoadError(errorText(err, "Couldn't load this step. Go back and try again.")));
    return () => {
      live = false;
    };
  }, [sendId]);

  const confirm = async () => {
    setError(null);
    setSending(true);
    try {
      const res = await api.post<{ send: SendView }>(`/api/beryva/demo/sends/${sendId}/confirm`, {});
      if (res.send.status === "failed") {
        setFailed(res.send);
        setSending(false);
        return;
      }
      window.location.assign(afterConfirmPath(res.send));
    } catch (err) {
      setError(errorText(err, "Couldn't confirm this. Try again."));
      setSending(false);
    }
  };

  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          {loadError}
        </p>
        <a href="/wallet" className="text-sm font-medium text-accent-text hover:underline">
          Back to your wallet
        </a>
      </div>
    );
  }
  if (!send) return <SkeletonList rows={4} label="Getting it ready" />;
  if (failed) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          It didn&apos;t go through: {failed.failure ?? "the network refused it."}
        </p>
        <a href="/wallet" className="text-sm font-medium text-accent-text hover:underline">
          Back to your wallet
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Notice title="Demo wallet">
        This wallet belongs to the demo, so BitKorra signs for it when you press Confirm. Your own wallet never works this way: its keys stay in your
        browser and every send needs your PIN or passkey.
      </Notice>
      <ReviewList>
        <ReviewRow label="Action">{actionLabel(send)}</ReviewRow>
        <ReviewRow label="To">
          <span className="flex flex-col gap-2">
            {send.recipient && <PersonLine person={send.recipient} />}
            {send.recipientName && <span className="font-medium">{send.recipientName}</span>}
            <CopyableCode value={send.to} label="Address" />
          </span>
        </ReviewRow>
        <ReviewRow label="Network">{send.network}</ReviewRow>
        {send.amount !== "0" && (
          <ReviewRow label="Amount" large>
            {send.amountFormatted} <span className="text-base text-text-muted">{send.symbol}</span>
          </ReviewRow>
        )}
        <ReviewRow label="Network fee">
          Up to {send.fee.maxFormatted} {send.fee.symbol}
        </ReviewRow>
        <ReviewRow label="From">
          <CopyableCode value={send.from} label="Your demo wallet" />
        </ReviewRow>
      </ReviewList>
      <p className="text-sm text-text">{IRREVERSIBLE}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={() => void confirm()} loading={sending} loadingText="Sending…">
          Confirm
        </Button>
        <Button size="lg" variant="secondary" onClick={() => window.history.back()} disabled={sending}>
          Back
        </Button>
      </div>
    </div>
  );
}
