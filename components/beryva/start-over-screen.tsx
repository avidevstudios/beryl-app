"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { TestnetBadge } from "@/components/beryva/testnet";
import { useKeyStatus, useRequestStartOver, useStartOverCode } from "@/hooks/beryva/use-keys";
import { ApiError } from "@/lib/api-client";
import { START_OVER_WAIT_HOURS } from "@/lib/beryva/limits";

/**
 * Phase I-4: start over, for someone who lost the recovery phrase and every
 * device and passkey (docs/beryva-key-design.md 6.7). Works while locked.
 * An email code, a security alert, then a 72-hour wait that anyone who can
 * still unlock the wallet can cancel.
 */
export function StartOverScreen() {
  const status = useKeyStatus();
  const sendCode = useStartOverCode();
  const request = useRequestStartOver();
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const s = status.data?.status;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    request.mutate(code);
  };

  const body = () => {
    if (status.isLoading || !s) return <SkeletonList rows={2} label="Loading" />;
    if (!s.hasWallet) {
      return (
        <Notice title="You don't have a BitKorra wallet">
          <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
        </Notice>
      );
    }
    if (s.startOver) {
      return (
        <Card className="flex flex-col gap-3">
          {s.startOver.ready ? (
            <>
              <h2 className="font-medium text-text">The wait is over</h2>
              <p className="text-sm text-text">You can create your new wallet now. It gets new addresses; the old wallet&apos;s funds stay at its old addresses.</p>
              <a href="/wallet/keys/setup" className="inline-flex h-11 items-center self-start rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
                Create new wallet
              </a>
            </>
          ) : (
            <>
              <h2 className="font-medium text-text">Starting over</h2>
              <p className="text-sm text-text">
                You can create a new wallet after {new Date(s.startOver.readyAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. Anyone who can still
                unlock this wallet can cancel it until then.
              </p>
            </>
          )}
        </Card>
      );
    }
    return (
      <Card className="flex flex-col gap-3">
        <Notice tone="warning" title="Only if you've lost everything">
          Use this only if you&apos;ve lost your recovery phrase and every device and passkey. Nobody, not even BitKorra support, can recover the old wallet. Its funds
          stay at its old addresses for good.
        </Notice>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-text">
          <li>We email you a code. Enter it here.</li>
          <li>We send a security alert, in the app and by email.</li>
          <li>After {START_OVER_WAIT_HOURS} hours you can create a new wallet, which replaces the old one on your account.</li>
        </ol>
        {!codeSent ? (
          <>
            {sendCode.error && (
              <p role="alert" className="text-sm text-danger">
                {sendCode.error instanceof ApiError ? sendCode.error.message : "Couldn't send the code. Try again."}
              </p>
            )}
            <Button variant="destructive" className="self-start" loading={sendCode.isPending} loadingText="Sending…" onClick={() => sendCode.mutate(undefined, { onSuccess: () => setCodeSent(true) })}>
              Email me a code
            </Button>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            <Field
              label="Code from the email"
              error={request.error ? (request.error instanceof ApiError ? request.error.message : "That didn't work. Try again.") : null}
            >
              {(props) => (
                <Input {...props} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className="max-w-[12rem]" />
              )}
            </Field>
            <Button type="submit" variant="destructive" className="self-start" loading={request.isPending} loadingText="Starting…" disabled={code.length !== 6}>
              Start over in {START_OVER_WAIT_HOURS} hours
            </Button>
          </form>
        )}
      </Card>
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Start over with a new wallet</h1>
      {body()}
    </div>
  );
}
