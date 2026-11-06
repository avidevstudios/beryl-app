"use client";

import { useState, type FormEvent } from "react";
import { KeyRound, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { QrCode } from "@/components/beryva/keys/qr-code";
import { adminApi, errorText } from "@/lib/admin/api";
import { createAdminPasskey, getAdminPasskey, passkeysSupported } from "@/lib/admin/webauthn";
import { ROLE_LABELS, type AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1: the console's door. A signed-in admin confirms it's them with
 * a passkey or an authenticator code every time they enter (and again after
 * 15 minutes without activity). The first time, they set up one of the two
 * with the one-time setup code from `npm run admin:grant`.
 */
export interface DoorState {
  role: AdminRole;
  name: string;
  hasPasskey: boolean;
  hasTotp: boolean;
  needsSetup: boolean;
}

export function AdminDoor({ door, onIn }: { door: DoorState; onIn: () => void }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col justify-center gap-5 px-gutter py-10">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-text-muted">BitKorra admin console</p>
        <h1 className="font-display text-3xl font-medium text-text">{door.needsSetup ? "Set up your sign-in" : "Confirm it's you"}</h1>
        <p className="text-sm text-text-muted">
          {door.name ? `${door.name}, ` : ""}
          {ROLE_LABELS[door.role]}.{" "}
          {door.needsSetup
            ? "The console needs a second check on top of your BitKorra sign-in. Use the setup code you were given."
            : "Every visit needs a fresh check. The console locks after 15 minutes without activity."}
        </p>
      </div>
      {door.needsSetup ? <Setup onIn={onIn} /> : <StepUp door={door} onIn={onIn} />}
    </main>
  );
}

function StepUp({ door, onIn }: { door: DoorState; onIn: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"passkey" | "totp" | null>(null);

  const withPasskey = async () => {
    setError(null);
    setBusy("passkey");
    try {
      const { challengeId, options } = await adminApi.post<{ challengeId: string; options: Record<string, unknown> }>("/api/admin/step-up/passkey/options");
      const response = await getAdminPasskey(options);
      await adminApi.post("/api/admin/step-up/passkey", { challengeId, response });
      onIn();
    } catch (err) {
      setError(err instanceof Error && !("status" in err) ? err.message : errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const withCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code.replace(/\s/g, ""))) return setError("Enter the 6-digit code from your authenticator app.");
    setBusy("totp");
    try {
      await adminApi.post("/api/admin/step-up/totp", { code });
      onIn();
    } catch (err) {
      setError(errorText(err));
      setCode("");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="flex flex-col gap-4">
      {door.hasPasskey && (
        <Button size="lg" onClick={() => void withPasskey()} loading={busy === "passkey"} loadingText="Waiting for your passkey…" disabled={!passkeysSupported()}>
          <KeyRound className="h-5 w-5" aria-hidden="true" />
          Use my passkey
        </Button>
      )}
      {door.hasPasskey && door.hasTotp && <p className="text-center text-sm text-text-muted">or</p>}
      {door.hasTotp && (
        <form onSubmit={withCode} className="flex flex-col gap-3" noValidate>
          <Field label="Code from your authenticator app">
            {(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono tracking-widest" />}
          </Field>
          <Button type="submit" variant={door.hasPasskey ? "secondary" : "primary"} loading={busy === "totp"} loadingText="Checking…">
            Continue
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </Card>
  );
}

function Setup({ onIn }: { onIn: () => void }) {
  const [setupCode, setSetupCode] = useState("");
  const [totp, setTotp] = useState<{ challengeId: string; secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const ready = setupCode.replace(/[^A-Za-z0-9]/g, "").length === 10;

  const passkey = async () => {
    setError(null);
    setBusy("passkey");
    try {
      const { challengeId, options } = await adminApi.post<{ challengeId: string; options: Record<string, unknown> }>("/api/admin/setup/passkey/options", { setupCode });
      const response = await createAdminPasskey(options);
      await adminApi.post("/api/admin/setup/passkey", { challengeId, response });
      onIn();
    } catch (err) {
      setError(err instanceof Error && !("status" in err) ? err.message : errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const startTotp = async () => {
    setError(null);
    setBusy("totp-start");
    try {
      setTotp(await adminApi.post("/api/admin/setup/totp/start", { setupCode }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const finishTotp = async (e: FormEvent) => {
    e.preventDefault();
    if (!totp) return;
    setError(null);
    if (!/^\d{6}$/.test(code.replace(/\s/g, ""))) return setError("Enter the 6-digit code the app shows.");
    setBusy("totp-finish");
    try {
      await adminApi.post("/api/admin/setup/totp/finish", { challengeId: totp.challengeId, code });
      onIn();
    } catch (err) {
      setError(errorText(err));
      setCode("");
    } finally {
      setBusy(null);
    }
  };

  if (totp) {
    return (
      <Card className="flex flex-col gap-4">
        <h2 className="font-medium text-text">Scan this with your authenticator app</h2>
        <div className="self-center">
          <QrCode value={totp.uri} label="Authenticator setup code" size={200} />
        </div>
        <p className="text-sm text-text-muted">
          Or type this key in: <span className="break-all font-mono text-text">{totp.secret.replace(/(.{4})/g, "$1 ").trim()}</span>
        </p>
        <Notice tone="warning" title="Shown once">
          This key isn&apos;t shown again. Don&apos;t screenshot it or send it to anyone.
        </Notice>
        <form onSubmit={finishTotp} className="flex flex-col gap-3" noValidate>
          <Field label="The 6-digit code the app shows now">
            {(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono tracking-widest" />}
          </Field>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" loading={busy === "totp-finish"} loadingText="Checking…">
            Finish setup
          </Button>
        </form>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4">
      <Field label="Setup code" hint="10 letters and numbers, from the owner. It works once, for 24 hours.">
        {(p) => <Input {...p} autoComplete="off" spellCheck={false} maxLength={12} value={setupCode} onChange={(e) => setSetupCode(e.target.value.toUpperCase())} className="font-mono tracking-widest" />}
      </Field>
      <div className="flex flex-col gap-2">
        <Button onClick={() => void passkey()} disabled={!ready || !passkeysSupported()} loading={busy === "passkey"} loadingText="Waiting for your passkey…">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          Set up a passkey
        </Button>
        <Button variant="secondary" onClick={() => void startTotp()} disabled={!ready} loading={busy === "totp-start"} loadingText="Starting…">
          <Smartphone className="h-5 w-5" aria-hidden="true" />
          Use an authenticator app
        </Button>
      </div>
      {!passkeysSupported() && <p className="text-sm text-text-muted">This browser can&apos;t use passkeys. Use an authenticator app instead.</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </Card>
  );
}
