"use client";

import { useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRequestPhoneCode, useVerifyPhoneCode } from "@/hooks/use-phone-verification";
import { ApiError } from "@/lib/api-client";

interface PhoneVerificationFormProps {
  /** Called with the verified E.164 number. */
  onVerified?: (phoneNumber: string) => void;
  /** Shown as a "Skip for now" link when provided (onboarding). */
  onSkip?: () => void;
  submitLabel?: string;
}

/**
 * Phase 8 — "Verify your number" → "Enter OTP" (docs/design mockup-3,
 * onboarding flow). Two steps on one form: send a code to the number,
 * then confirm it. Used by onboarding and by the own-profile setup card.
 */
export function PhoneVerificationForm({ onVerified, onSkip, submitLabel = "Verify" }: PhoneVerificationFormProps) {
  const [step, setStep] = useState<"number" | "code">("number");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [sentTo, setSentTo] = useState<{ phoneNumber: string; masked: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const requestCode = useRequestPhoneCode();
  const verifyCode = useVerifyPhoneCode();

  const sendCode = async () => {
    setError(null);
    try {
      const result = await requestCode.mutateAsync(phoneNumber);
      setSentTo({ phoneNumber: result.phoneNumber, masked: result.maskedPhoneNumber });
      setCode("");
      setStep("code");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't send the code. Try again.");
    }
  };

  const handleSendCode = (e: FormEvent) => {
    e.preventDefault();
    void sendCode();
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!sentTo) return;
    setError(null);
    try {
      const result = await verifyCode.mutateAsync({ phoneNumber: sentTo.phoneNumber, code });
      onVerified?.(result.phoneNumber);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed.");
    }
  };

  if (step === "code" && sentTo) {
    return (
      <form onSubmit={handleVerify} className="flex flex-col gap-3">
        <label htmlFor="phone-code" className="text-sm text-text-muted">
          We sent a 6-digit code to <span className="font-medium text-text">{sentTo.masked}</span>
        </label>
        <Input
          id="phone-code"
          inputMode="numeric"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          placeholder="123456"
          aria-label="Verification code"
          className="text-center tracking-[0.5em]"
        />
        {error && (
          <p className="text-sm text-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={verifyCode.isPending || code.length !== 6}>
          {verifyCode.isPending && <Spinner />}
          {submitLabel}
        </Button>
        <div className="flex justify-between text-sm">
          <button
            type="button"
            className="text-text-muted underline"
            onClick={() => {
              setStep("number");
              setError(null);
            }}
          >
            Change number
          </button>
          <button
            type="button"
            className="text-primary underline disabled:opacity-50"
            onClick={() => void sendCode()}
            disabled={requestCode.isPending}
          >
            Resend code
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSendCode} className="flex flex-col gap-3">
      <label htmlFor="phone-number" className="text-sm text-text-muted">
        Enter your phone number with country code to receive a code.
      </label>
      <Input
        id="phone-number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={phoneNumber}
        onChange={(e) => setPhoneNumber(e.target.value)}
        placeholder="+1 555 123 4567"
        aria-label="Phone number"
      />
      {error && (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={requestCode.isPending || phoneNumber.trim().length === 0}>
        {requestCode.isPending && <Spinner />}
        Send code
      </Button>
      {onSkip && (
        <button type="button" className="text-sm text-text-muted underline" onClick={onSkip}>
          Skip for now
        </button>
      )}
    </form>
  );
}
