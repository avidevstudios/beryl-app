"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, AtSign, Fingerprint, KeyRound, Lock, Smartphone } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useSendSettings, useUpdateSendSettings } from "@/hooks/beryva/use-send";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge, NoRecoveryNotice } from "@/components/beryva/keys/parts";
import {
  isLockedError,
  unlockPath,
  useAutoLock,
  useBeryvaSecurity,
  useCancelStartOver,
  useKeyStatus,
  useLockNow,
  useRemovePasskey,
  useRevokeDevice,
} from "@/hooks/beryva/use-keys";
import { ApiError } from "@/lib/api-client";
import { getDevice } from "@/lib/beryva/keys/device-store";

/**
 * Phase I-4: Beryva security. Show the recovery phrase again, change the
 * PIN, passkeys, devices (removing one kills its PIN for good), a pending
 * start over (cancel), and Lock. Unlocked only. Every step that touches
 * the keys opens on its own key page.
 *
 * Phase I-5: "Let people send to me by username", and confirming sends
 * with a passkey that has no PRF on this device (the passkey gate).
 */
function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Never";
}

const linkButton = "inline-flex h-11 items-center gap-1.5 self-start rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised";

export function SecurityScreen({ userId }: { userId: string }) {
  const status = useKeyStatus();
  const s = status.data?.status;
  const unlocked = Boolean(s?.unlocked);
  const { devices, passkeys } = useBeryvaSecurity(unlocked);
  useAutoLock(s?.unlock ?? null);
  const lock = useLockNow();
  const revoke = useRevokeDevice();
  const removePasskey = useRemovePasskey();
  const cancelStartOver = useCancelStartOver();
  const sendSettings = useSendSettings(unlocked);
  const updateSendSettings = useUpdateSendSettings();
  const { toast } = useToast();
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  const [confirmDevice, setConfirmDevice] = useState<{ deviceId: string; label: string } | null>(null);
  const [confirmPasskey, setConfirmPasskey] = useState<{ passkeyId: string; label: string } | null>(null);

  useEffect(() => {
    // Only the device id (to mark "This device"); the record's keys can't be read.
    void getDevice(userId)
      .then((r) => setThisDevice(r?.deviceId ?? null))
      .catch(() => setThisDevice(null));
  }, [userId]);

  useEffect(() => {
    if ((s && s.hasWallet && !s.unlocked) || isLockedError(devices.error)) window.location.replace(unlockPath("/wallet/security"));
  }, [s, devices.error]);

  if (status.isLoading || !s) return <SkeletonList rows={4} label="Loading BitKorra security" />;
  if (!s.hasWallet) {
    return (
      <div className="mx-auto max-w-xl px-4 py-6">
        <Notice title="You don't have a BitKorra wallet yet">
          <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
        </Notice>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        <LockBadge locked={!unlocked} />
      </div>
      <h1 className="font-display text-xl font-semibold text-text">BitKorra security</h1>
      {s?.unlock?.demo && (
        <Notice title="This is a demo wallet">
          It has no PIN, passkey or recovery phrase for you to keep: it belongs to the demo, and BitKorra signs for it. A wallet you make with your
          own account is different. Its keys are made in your browser, and only your PIN or passkey opens them.
        </Notice>
      )}

      {s.startOver && (
        <Notice tone="warning" title={s.startOver.ready ? "Start over is ready" : "Someone asked to start your wallet over"}>
          {s.startOver.ready
            ? "A new wallet can now replace this one. If you didn't ask for this, cancel it."
            : `A new wallet can replace this one after ${when(s.startOver.readyAt)}. If this wasn't you, cancel it now.`}
          <div className="mt-2">
            <Button
              size="sm"
              variant="destructive"
              loading={cancelStartOver.isPending}
              loadingText="Cancelling…"
              onClick={() =>
                cancelStartOver.mutate(undefined, {
                  onSuccess: () => toast({ title: "Start over cancelled", tone: "success" }),
                  onError: (err) => toast({ title: err instanceof ApiError ? err.message : "Couldn't cancel. Try again.", tone: "error" }),
                })
              }
            >
              Cancel start over
            </Button>
          </div>
        </Notice>
      )}

      <Card as="section" aria-labelledby="sec-username" className="flex flex-col gap-2">
        <h2 id="sec-username" className="flex items-center gap-2 font-medium text-text">
          <AtSign className="h-5 w-5" aria-hidden="true" /> Sending to you
        </h2>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p id="sec-username-label" className="text-sm font-medium text-text">
              Let people send to me by username
            </p>
            <p id="sec-username-hint" className="text-sm text-text-muted">
              Anyone on BitKorra or Beryl who types your @username can then see your BitKorra address for the network they pick, and send to it. Turned off, they need your
              address.
            </p>
          </div>
          <Switch
            checked={sendSettings.data?.settings?.sendByUsername ?? true}
            labelledBy="sec-username-label"
            describedBy="sec-username-hint"
            disabled={sendSettings.isLoading || updateSendSettings.isPending}
            onChange={(on) =>
              updateSendSettings.mutate(on, {
                onSuccess: () => toast({ title: on ? "People can send to your username" : "Sending by username is off", tone: "success" }),
                onError: (err) => toast({ title: err instanceof ApiError ? err.message : "Couldn't change it. Try again.", tone: "error" }),
              })
            }
          />
        </div>
      </Card>

      <Card as="section" aria-labelledby="sec-phrase" className="flex flex-col gap-2">
        <h2 id="sec-phrase" className="flex items-center gap-2 font-medium text-text">
          <KeyRound className="h-5 w-5" aria-hidden="true" /> Recovery phrase
        </h2>
        <p className="text-sm text-text">See your 12 words again after a PIN or passkey check. You&apos;ll get a security alert each time.</p>
        <NoRecoveryNotice />
        <a href="/wallet/keys/phrase" className={linkButton}>
          Show recovery phrase
        </a>
      </Card>

      <Card as="section" aria-labelledby="sec-pin" className="flex flex-col gap-2">
        <h2 id="sec-pin" className="flex items-center gap-2 font-medium text-text">
          <Lock className="h-5 w-5" aria-hidden="true" /> PIN
        </h2>
        <p className="text-sm text-text">Each device has its own 6-digit PIN. After 10 wrong tries it stops working on that device for good.</p>
        <a href="/wallet/keys/pin" className={linkButton}>
          Change PIN on this device
        </a>
      </Card>

      <Card as="section" aria-labelledby="sec-passkeys" className="flex flex-col gap-2">
        <h2 id="sec-passkeys" className="flex items-center gap-2 font-medium text-text">
          <Fingerprint className="h-5 w-5" aria-hidden="true" /> Passkeys
        </h2>
        {passkeys.isLoading ? (
          <SkeletonList rows={1} label="Loading passkeys" />
        ) : (passkeys.data?.passkeys ?? []).length === 0 ? (
          <p className="text-sm text-text-muted">No passkeys yet.</p>
        ) : (
          <ul className="flex flex-col">
            {passkeys.data!.passkeys.map((p) => (
              <li key={p.passkeyId} className="flex flex-wrap items-center gap-2 border-b-hairline border-border py-2 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-text">{p.label}</p>
                  <p className="text-xs text-text-muted">
                    Added {when(p.addedAt)}. Last used {when(p.lastUsedAt)}.
                  </p>
                </div>
                <Badge tone={p.canOpenWallet ? "success" : "neutral"}>{p.canOpenWallet ? "Can open wallet" : "Unlock only"}</Badge>
                <Button size="sm" variant="ghost" onClick={() => setConfirmPasskey({ passkeyId: p.passkeyId, label: p.label })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <a href="/wallet/keys/passkey" className={linkButton}>
          Add a passkey
        </a>
        {(passkeys.data?.passkeys ?? []).some((p) => !p.canOpenWallet) && (
          <>
            <p className="text-sm text-text">
              A passkey marked &quot;Unlock only&quot; can also confirm sends on this device once you turn it on here, with your PIN first.
            </p>
            <a href="/wallet/keys/passkey?mode=gate" className={linkButton}>
              Confirm sends with a passkey on this device
            </a>
          </>
        )}
      </Card>

      <Card as="section" aria-labelledby="sec-devices" className="flex flex-col gap-2">
        <h2 id="sec-devices" className="flex items-center gap-2 font-medium text-text">
          <Smartphone className="h-5 w-5" aria-hidden="true" /> Devices with a PIN
        </h2>
        <p className="text-sm text-text">Remove a device you lost or don&apos;t use. Its PIN stops working at once, even for someone who knows it.</p>
        {devices.isLoading ? (
          <SkeletonList rows={1} label="Loading devices" />
        ) : (
          <ul className="flex flex-col">
            {(devices.data?.devices ?? []).map((d) => (
              <li key={d.deviceId} className="flex flex-wrap items-center gap-2 border-b-hairline border-border py-2 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text">
                    {d.label}
                    {d.deviceId === thisDevice && <Badge tone="accent">This device</Badge>}
                    {d.pinDisabled && <Badge tone="warning">PIN off</Badge>}
                  </p>
                  <p className="text-xs text-text-muted">
                    Added {when(d.addedAt)}. Last used {when(d.lastUsedAt)}.
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDevice({ deviceId: d.deviceId, label: d.label })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-text-muted">Logging a device out in Settings, Devices also removes it here.</p>
      </Card>

      <Button
        variant="secondary"
        className="self-start"
        loading={lock.isPending}
        loadingText="Locking…"
        onClick={() => lock.mutate(undefined, { onSettled: () => window.location.assign(unlockPath("/wallet")) })}
      >
        <Lock className="h-5 w-5" aria-hidden="true" /> Lock BitKorra now
      </Button>

      {confirmDevice && (
        <ConfirmDialog
          title={`Remove ${confirmDevice.label}?`}
          description={
            confirmDevice.deviceId === thisDevice
              ? "This is the device you're using. Its PIN stops working at once. To use BitKorra here again you'll need a passkey or your recovery phrase."
              : "Its PIN stops working at once, even for someone who knows it. To use BitKorra there again you'll need a passkey or your recovery phrase."
          }
          confirmLabel="Remove device"
          pendingLabel="Removing…"
          pending={revoke.isPending}
          error={revoke.error ? (revoke.error instanceof ApiError ? revoke.error.message : "Couldn't remove the device. Try again.") : null}
          onClose={() => {
            revoke.reset();
            setConfirmDevice(null);
          }}
          onConfirm={() =>
            revoke.mutate(confirmDevice.deviceId, {
              onSuccess: () => {
                setConfirmDevice(null);
                toast({ title: "Device removed", tone: "success" });
              },
            })
          }
        />
      )}
      {confirmPasskey && (
        <ConfirmDialog
          title={`Remove the passkey ${confirmPasskey.label}?`}
          description="You won't be able to unlock BitKorra with it any more. Your PIN and recovery phrase keep working."
          confirmLabel="Remove passkey"
          pendingLabel="Removing…"
          pending={removePasskey.isPending}
          error={removePasskey.error ? (removePasskey.error instanceof ApiError ? removePasskey.error.message : "Couldn't remove the passkey. Try again.") : null}
          onClose={() => {
            removePasskey.reset();
            setConfirmPasskey(null);
          }}
          onConfirm={() =>
            removePasskey.mutate(confirmPasskey.passkeyId, {
              onSuccess: () => {
                setConfirmPasskey(null);
                toast({ title: "Passkey removed", tone: "success" });
              },
            })
          }
        />
      )}
    </div>
  );
}
