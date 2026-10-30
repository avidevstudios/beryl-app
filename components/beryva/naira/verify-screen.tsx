"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { LockBadge } from "@/components/beryva/keys/parts";
import { NairaSandboxNotice } from "@/components/beryva/naira/parts";
import { Badge } from "@/components/ui/badge";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { useNairaKyc, useSubmitAddress, useSubmitIdentity } from "@/hooks/beryva/use-naira";
import { ApiError } from "@/lib/api-client";
import { formatNaira } from "@/lib/beryva/naira/money";
import { TIER_REQUIREMENTS } from "@/lib/beryva/naira/config";
import type { NairaKycView, NairaTier } from "@/types/beryva-naira";

/**
 * Phase I-7: identity checks for naira (KYC), one tier at a time.
 * Tier 1 is the sign-in email and a verified phone; Tier 2 a BVN or NIN
 * with the legal name and date of birth, and a selfie; Tier 3 proof of
 * address. The BVN or NIN and the birthday go to the check and are
 * forgotten; the selfie and the document are read in this browser and
 * only their fingerprint (SHA-256) is sent while checks are simulated.
 */
const NG_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT Abuja", "Gombe", "Imo", "Jigawa",
  "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
];

export async function fileSha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function VerifyScreen() {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const kyc = useNairaKyc(Boolean(keyStatus?.unlocked));
  const k = kyc.data?.kyc;

  useEffect(() => {
    if (isLockedError(kyc.error) || (keyStatus?.hasWallet && !keyStatus.unlocked)) window.location.replace(unlockPath("/wallet/naira/verify"));
  }, [kyc.error, keyStatus]);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet/naira" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Naira
        </a>
        <span className="flex-1" />
        {k && <Badge tone="warning">ID checks: {k.provider.mode === "sandbox" ? `${k.provider.label} sandbox` : "Simulated"}</Badge>}
        {keyStatus?.hasWallet && <LockBadge locked={false} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Verify your identity</h1>
      <NairaSandboxNotice />
      {kyc.isLoading || !k ? (
        kyc.error && !isLockedError(kyc.error) ? (
          <p role="alert" className="text-sm text-danger">
            {kyc.error instanceof ApiError ? kyc.error.message : "Couldn't load your verification."}
          </p>
        ) : (
          <SkeletonList rows={3} label="Loading your verification" />
        )
      ) : (
        <>
          <TierList kyc={k} />
          {k.tier < 1 && (
            <Card className="flex flex-col gap-2">
              <h2 className="font-medium text-text">Tier 1: verify your phone</h2>
              <p className="text-sm text-text">Your email is already verified by your sign-in code. Add and verify your phone number in Settings, then come back.</p>
              <a href="/settings" className="self-start text-sm font-medium text-accent-text hover:underline">
                Open Settings
              </a>
            </Card>
          )}
          {k.tier === 1 && <IdentityForm simulated={k.provider.mode === "simulated"} />}
          {k.tier === 2 && k.tier3Review?.status === "pending" && (
            <Card className="flex flex-col gap-2">
              <h2 className="font-medium text-text">Tier 3: waiting for review</h2>
              <p className="text-sm text-text">
                We got your proof of address for {k.tier3Review.city}, {k.tier3Review.state}. Someone at BitKorra checks it, usually within 2 working days. We&apos;ll send you a
                notification.
              </p>
            </Card>
          )}
          {k.tier === 2 && k.tier3Review?.status !== "pending" && (
            <>
              {k.tier3Review?.status === "rejected" && (
                <Notice tone="warning" title="Your last proof of address wasn't accepted">
                  {k.tier3Review.rejectedMessage ?? "Send another document."}
                </Notice>
              )}
              <AddressForm simulated={k.provider.mode === "simulated"} />
            </>
          )}
          {k.tier === 3 && <p className="text-sm text-text">You&apos;re fully verified.</p>}
          <p className="text-sm text-text-muted">
            BitKorra keeps only the last 4 digits of your BVN or NIN, your verified name and when each check passed. It doesn&apos;t keep the full number, your date of
            birth, your selfie or your document.
          </p>
        </>
      )}
    </div>
  );
}

function TierList({ kyc }: { kyc: NairaKycView }) {
  return (
    <ol className="flex flex-col gap-2" aria-label="Verification tiers">
      {([1, 2, 3] as const).map((t) => {
        const l = kyc.limits[t as NairaTier];
        const done = kyc.tier >= t;
        return (
          <li key={t}>
            <Card padding="sm" className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-raised text-sm font-medium text-text" aria-hidden="true">
                {done ? <Check className="h-4 w-4" /> : t}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                <span className="font-medium text-text">
                  Tier {t}
                  {done ? " (done)" : kyc.tier + 1 === t ? " (next)" : ""}
                </span>
                <span className="text-text-muted">{TIER_REQUIREMENTS[t]}</span>
                <span className="text-text-muted">
                  {l.maxBalance === null ? "No balance cap" : `Balance up to ${formatNaira(l.maxBalance)}`}, send {formatNaira(l.dailyOut)} a day
                  {l.trade ? `, buy and sell ${formatNaira(l.trade.daily)} a day` : ", no buying or selling crypto"}.
                </span>
                {t === 2 && kyc.tier2 && (
                  <span className="text-text-muted">
                    {kyc.tier2.method.toUpperCase()} ending {kyc.tier2.last4}, {kyc.tier2.legalName}
                  </span>
                )}
                {t === 3 && kyc.tier3 && (
                  <span className="text-text-muted">
                    {kyc.tier3.city}, {kyc.tier3.state}
                  </span>
                )}
              </span>
            </Card>
          </li>
        );
      })}
    </ol>
  );
}

function IdentityForm({ simulated }: { simulated: boolean }) {
  const submit = useSubmitIdentity();
  const { toast } = useToast();
  const [method, setMethod] = useState<"bvn" | "nin">("bvn");
  const [number, setNumber] = useState("");
  const [first, setFirst] = useState("");
  const [middle, setMiddle] = useState("");
  const [last, setLast] = useState("");
  const [dob, setDob] = useState("");
  const [selfie, setSelfie] = useState<{ name: string; sha: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onSelfie = async (file: File | undefined) => {
    setSelfie(null);
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_FILE_BYTES) {
      setError("Pick a photo of your face, up to 10 MB.");
      return;
    }
    setSelfie({ name: file.name, sha: await fileSha256(file) });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{11}$/.test(number)) return setError(`Your ${method.toUpperCase()} has 11 digits.`);
    if (!first.trim() || !last.trim()) return setError("Enter your first and last name as they are on your ID.");
    if (!dob) return setError("Enter your date of birth.");
    if (!selfie) return setError("Take a selfie.");
    submit.mutate(
      { method, number, firstName: first.trim(), lastName: last.trim(), middleName: middle.trim() || undefined, dateOfBirth: dob, selfieSha256: selfie.sha },
      {
        onSuccess: () => {
          setNumber("");
          toast({ title: "Identity verified. You're now Tier 2.", tone: "success" });
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : "That didn't work. Try again."),
      }
    );
  };

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-medium text-text">Tier 2: your BVN or NIN, and a selfie</h2>
      {simulated && (
        <Notice tone="warning" title="Simulated check">
          No real identity service is called yet. Any 11 digits pass; a number ending in 0000 doesn&apos;t match the name, one ending in 9999 isn&apos;t found.
        </Notice>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium text-text">Which number?</legend>
          <div className="flex gap-4">
            {(["bvn", "nin"] as const).map((m) => (
              <label key={m} className="inline-flex min-h-tap items-center gap-2 text-sm text-text">
                <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} />
                {m === "bvn" ? "BVN (Bank Verification Number)" : "NIN (National Identification Number)"}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={method.toUpperCase()} hint="11 digits. Used for this check only, never stored.">
          {(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={11} value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} />}
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="First name">{(p) => <Input {...p} autoComplete="given-name" value={first} onChange={(e) => setFirst(e.target.value)} maxLength={60} />}</Field>
          <Field label="Middle name (optional)">{(p) => <Input {...p} autoComplete="additional-name" value={middle} onChange={(e) => setMiddle(e.target.value)} maxLength={60} />}</Field>
          <Field label="Last name">{(p) => <Input {...p} autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} maxLength={60} />}</Field>
        </div>
        <Field label="Date of birth" hint="Used for this check only, never stored.">
          {(p) => <Input {...p} type="date" autoComplete="bday" value={dob} onChange={(e) => setDob(e.target.value)} />}
        </Field>
        <Field label="Selfie" hint={selfie ? `Ready: ${selfie.name}` : "Take a clear photo of your face in good light. It's checked and not kept."}>
          {(p) => <input {...p} type="file" accept="image/*" capture="user" className={inputClassName} onChange={(e) => void onSelfie(e.target.files?.[0])} />}
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" className="self-start" loading={submit.isPending} loadingText="Checking…">
          Verify my identity
        </Button>
      </form>
    </Card>
  );
}

function AddressForm({ simulated }: { simulated: boolean }) {
  const submit = useSubmitAddress();
  const { toast } = useToast();
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [doc, setDoc] = useState<{ name: string; sha: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onDoc = async (file: File | undefined) => {
    setDoc(null);
    if (!file) return;
    if (!(file.type.startsWith("image/") || file.type === "application/pdf") || file.size > MAX_FILE_BYTES) {
      setError("Pick a photo or PDF of the document, up to 10 MB.");
      return;
    }
    setDoc({ name: file.name, sha: await fileSha256(file) });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (line1.trim().length < 5 || city.trim().length < 2 || !state) return setError("Enter your full address.");
    if (!doc) return setError("Add a utility bill or bank statement from the last 3 months.");
    submit.mutate(
      { line1: line1.trim(), city: city.trim(), state, documentSha256: doc.sha },
      {
        onSuccess: () => toast({ title: "Sent for review. We'll let you know.", tone: "success" }),
        onError: (err) => setError(err instanceof ApiError ? err.message : "That didn't work. Try again."),
      }
    );
  };

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-medium text-text">Tier 3: proof of address</h2>
      {simulated && (
        <Notice tone="warning" title="Simulated check">
          No real document check yet: the document stays on this device and only its fingerprint is sent.
        </Notice>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        <Field label="Street address">{(p) => <Input {...p} autoComplete="address-line1" value={line1} onChange={(e) => setLine1(e.target.value)} maxLength={120} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="City or town">{(p) => <Input {...p} autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} maxLength={60} />}</Field>
          <Field label="State">
            {(p) => (
              <select {...p} className={inputClassName} value={state} onChange={(e) => setState(e.target.value)}>
                <option value="">Pick a state</option>
                {NG_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Utility bill or bank statement" hint={doc ? `Ready: ${doc.name}` : "From the last 3 months, showing your name and this address."}>
          {(p) => <input {...p} type="file" accept="image/*,application/pdf" className={inputClassName} onChange={(e) => void onDoc(e.target.files?.[0])} />}
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" className="self-start" loading={submit.isPending} loadingText="Sending…">
          Send for review
        </Button>
      </form>
    </Card>
  );
}
