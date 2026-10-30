"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Spinner } from "@/components/ui/spinner";
import { WalletSignIn, WALLET_ONLY_WARNING } from "@/components/auth/wallet-sign-in";
import { api, ApiError } from "@/lib/api-client";

export interface SignInWalletView {
  walletId: string;
  chain: "ethereum" | "solana";
  address: string;
  addedAt: string;
  lastUsedAt: string | null;
}

interface SignInMethods {
  email: string | null;
  wallets: SignInWalletView[];
}

const KEY = ["settings", "sign-in"] as const;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/**
 * Phase W-1: Settings → Sign-in. How this account signs in: its email (a
 * wallet-only account can add one, proved with a code) and up to five
 * wallets (Ethereum or Solana). The last way in can't be removed.
 */
export function SignInSettings() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: KEY, queryFn: () => api.get<SignInMethods>("/api/settings/sign-in") });
  const [adding, setAdding] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (walletId: string) => api.delete(`/api/settings/sign-in/wallets/${walletId}`),
    onSuccess: () => {
      setConfirmRemove(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (error || !data) return <p role="alert" className="text-sm text-error">Couldn&apos;t load how you sign in.</p>;

  const onlyOne = !data.email && data.wallets.length <= 1;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2" aria-labelledby="email-heading">
        <h2 id="email-heading" className="text-sm font-semibold text-text">
          Email
        </h2>
        {data.email ? (
          <p className="text-sm text-text">
            {data.email} <span className="text-text-muted">· sign-in codes are sent here</span>
          </p>
        ) : (
          <>
            <Notice tone="warning" title="No email on this account">
              {WALLET_ONLY_WARNING}
            </Notice>
            <AddEmail onAdded={() => void qc.invalidateQueries({ queryKey: KEY })} />
          </>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="wallets-heading">
        <h2 id="wallets-heading" className="text-sm font-semibold text-text">
          Sign-in wallets
        </h2>
        <p className="text-sm text-text-muted">
          Wallets that can sign you in. They&apos;re separate from your BitKorra wallet: signing in with one doesn&apos;t open BitKorra or move anything.
        </p>
        {data.wallets.length > 0 && (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
            {data.wallets.map((w) => (
              <li key={w.walletId} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-text">
                    {w.chain === "ethereum" ? "Ethereum" : "Solana"} <code className="font-mono">{short(w.address)}</code>
                  </span>
                  <span className="block text-xs text-text-muted">
                    Added {when(w.addedAt)}
                    {w.lastUsedAt ? ` · Last used ${when(w.lastUsedAt)}` : ""}
                  </span>
                </span>
                {confirmRemove === w.walletId ? (
                  <span className="flex gap-2">
                    <Button size="sm" variant="destructive" loading={remove.isPending} loadingText="Removing…" onClick={() => remove.mutate(w.walletId)}>
                      Remove
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(null)}>
                      Keep
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={onlyOne}
                    title={onlyOne ? "This is your only way to sign in." : undefined}
                    onClick={() => {
                      remove.reset();
                      setConfirmRemove(w.walletId);
                    }}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {confirmRemove && <p className="text-sm text-text-muted">This wallet won&apos;t be able to sign you in any more.</p>}
        {remove.error && (
          <p role="alert" className="text-sm text-error">
            {remove.error.message}
          </p>
        )}
        {adding ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
            <WalletSignIn
              purpose="link"
              onDone={() => {
                setAdding(false);
                void qc.invalidateQueries({ queryKey: KEY });
              }}
            />
            <Button variant="ghost" className="self-start" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="secondary" className="self-start" onClick={() => setAdding(true)}>
            Add a sign-in wallet
          </Button>
        )}
      </section>
    </div>
  );
}

function AddEmail({ onAdded }: { onAdded: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!sent) {
        await api.post("/api/settings/sign-in/email/code", { email });
        setSent(true);
      } else {
        await api.post("/api/settings/sign-in/email", { email, code });
        onAdded();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2" noValidate>
      <label htmlFor="add-email" className="text-sm font-medium text-text">
        Add an email
      </label>
      <Input id="add-email" type="email" value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
      {sent && (
        <>
          <label htmlFor="add-email-code" className="text-sm font-medium text-text">
            The 6-digit code sent to {email}
          </label>
          <Input id="add-email-code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <Button type="submit" className="self-start" loading={busy} loadingText={sent ? "Checking…" : "Sending…"} disabled={sent ? code.length !== 6 : !email}>
        {sent ? "Add email" : "Send code"}
      </Button>
    </form>
  );
}
