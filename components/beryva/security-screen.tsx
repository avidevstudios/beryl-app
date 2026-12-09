"use client";

import { useEffect, useState } from "react";
import { AtSign, Fingerprint, KeyRound, Lock, ShieldCheck, Smartphone } from "lucide-react";
import { IconTile, SectionLabel, TopBar } from "@/components/ui/top-bar";
import { NavRow } from "@/components/ui/nav-row";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { useSendSettings, useUpdateSendSettings } from "@/hooks/beryva/use-send";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
 *
 * Phase UI: the Security design (docs/design/new-ui/bitkorra/Security.html):
 * a status card, then Unlock, Recovery and Devices as rows in cards.
 */
function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Never";
}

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
      <div className="mx-auto flex max-w-xl flex-col gap-4 px-5 pb-6 pt-6">
        <TopBar title="Security" backHref="/wallet" backLabel="Back to Wallet" />
        <Notice title="You don't have a BitKorra wallet yet">
          <a href="/wallet" className="font-medium text-accent-text hover:underline">Go to Wallet</a> to create one.
        </Notice>
      </div>
    );
  }

  const passkeyList = passkeys.data?.passkeys ?? [];
  const deviceList = devices.data?.devices ?? [];
  const demo = Boolean(s.unlock?.demo);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col px-5 pb-6 pt-6">
      <TopBar title="Security" backHref="/wallet" backLabel="Back to Wallet" />
      <p className="mt-3 flex flex-wrap gap-2">
        <TestnetBadge />
        <LockBadge locked={!unlocked} />
      </p>

      {/* Phase UI: the Security design's status card. */}
      <section aria-label="Wallet protection" className="mt-[18px] flex items-center gap-3 rounded-card border border-border bg-surface p-4">
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", s.startOver ? "bg-warning/14 text-warning" : "bg-accent/14 text-accent")} aria-hidden="true">
          <ShieldCheck className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold text-text">{demo ? "A demo wallet" : s.startOver ? "Check your wallet" : "Your wallet is protected"}</span>
          <span className="block text-xs text-text-muted">
            {demo
              ? "BitKorra signs for it. It has no PIN or phrase of yours."
              : `PIN on${passkeyList.length ? `, ${passkeyList.length} ${passkeyList.length === 1 ? "passkey" : "passkeys"}` : ", no passkey yet"}, ${deviceList.length || 1} ${deviceList.length === 1 ? "device" : "devices"}`}
          </span>
        </span>
      </section>

      {demo && (
        <Notice className="mt-3" title="This is a demo wallet">
          It has no PIN, passkey or recovery phrase for you to keep: it belongs to the demo, and BitKorra signs for it. A wallet you make with your
          own account is different. Its keys are made in your browser, and only your PIN or passkey opens them.
        </Notice>
      )}

      {s.startOver && (
        <Notice className="mt-3" tone="warning" title={s.startOver.ready ? "Start over is ready" : "Someone asked to start your wallet over"}>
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

      <section aria-labelledby="sec-pin">
        <SectionLabel id="sec-pin">Unlock</SectionLabel>
        <div className="card-list">
          <NavRow icon={<Lock />} title="PIN" subtitle="6 digits, one per device · change PIN on this device" href="/wallet/keys/pin" />
          <NavRow icon={<Fingerprint />} title="Add a passkey" subtitle={passkeyList.length ? `${passkeyList.length} saved` : "None saved yet"} href="/wallet/keys/passkey" />
          {passkeys.isLoading ? (
            <SkeletonList rows={1} label="Loading passkeys" />
          ) : (
            passkeyList.map((p) => (
              <div key={p.passkeyId} className="flex min-h-[60px] items-center gap-3 py-3">
                <IconTile tone="deep">
                  <Fingerprint />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-text">
                    {p.label}
                    <Badge tone={p.canOpenWallet ? "success" : "neutral"}>{p.canOpenWallet ? "Can open wallet" : "Unlock only"}</Badge>
                  </p>
                  <p className="text-xs text-text-muted">
                    Added {when(p.addedAt)}. Last used {when(p.lastUsedAt)}.
                  </p>
                </div>
                <button type="button" onClick={() => setConfirmPasskey({ passkeyId: p.passkeyId, label: p.label })} className="inline-flex min-h-tap items-center px-1 text-[13px] font-semibold text-danger hover:underline">
                  Remove
                </button>
              </div>
            ))
          )}
          {passkeyList.some((p) => !p.canOpenWallet) && (
            <NavRow icon={<Fingerprint />} title="Confirm sends with a passkey" subtitle="On this device, after your PIN. For passkeys marked Unlock only." href="/wallet/keys/passkey?mode=gate" />
          )}
          <NavRow
            icon={<Lock />}
            title="Lock BitKorra now"
            subtitle={lock.isPending ? "Locking…" : "Your PIN or passkey opens it again"}
            onClick={() => lock.mutate(undefined, { onSettled: () => window.location.assign(unlockPath("/wallet")) })}
          />
        </div>
        <p className="mt-2 text-xs leading-normal text-text-muted">Each device has its own 6-digit PIN. After 10 wrong tries it stops working on that device for good.</p>
      </section>

      <section aria-labelledby="sec-phrase">
        <SectionLabel id="sec-phrase">Recovery</SectionLabel>
        <div className="card-list">
          <NavRow icon={<KeyRound />} title="Show recovery phrase" subtitle="Needs your PIN or passkey. You get a security alert each time." href="/wallet/keys/phrase" />
        </div>
        <div className="mt-3">
          <NoRecoveryNotice />
        </div>
      </section>

      <section aria-labelledby="sec-username">
        <SectionLabel id="sec-username">Sending to you</SectionLabel>
        <div className="card-list">
          <div className="flex min-h-[60px] items-center gap-3 py-3">
            <IconTile>
              <AtSign />
            </IconTile>
            <div className="min-w-0 flex-1">
              <p id="sec-username-label" className="text-[15px] font-semibold text-text">
                Let people send to me by username
              </p>
              <p id="sec-username-hint" className="text-xs leading-normal text-text-muted">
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
        </div>
      </section>

      <section aria-labelledby="sec-devices">
        <SectionLabel id="sec-devices">Devices</SectionLabel>
        {devices.isLoading ? (
          <SkeletonList rows={1} label="Loading devices" />
        ) : (
          <ul className="card-list">
            {deviceList.map((d) => (
              <li key={d.deviceId} className="flex min-h-[60px] items-center gap-3 py-3">
                <IconTile>
                  <Smartphone />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-text">
                    {d.label}
                    {d.deviceId === thisDevice && <Badge tone="accent">This device</Badge>}
                    {d.pinDisabled && <Badge tone="warning">PIN off</Badge>}
                  </p>
                  <p className="text-xs text-text-muted">
                    Added {when(d.addedAt)}. Last used {when(d.lastUsedAt)}.
                  </p>
                </div>
                <button type="button" onClick={() => setConfirmDevice({ deviceId: d.deviceId, label: d.label })} className="inline-flex min-h-tap items-center px-1 text-[13px] font-semibold text-danger hover:underline">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs leading-normal text-text-muted">
          Remove a device you lost or don&apos;t use. Its PIN stops working at once, even for someone who knows it. Logging a device out in Settings, Devices also removes it here.
        </p>
      </section>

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
