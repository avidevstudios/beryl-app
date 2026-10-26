"use client";

import { fromB64u, toB64u } from "@/lib/beryva/keys/bytes";

/**
 * Phase A-1: admin passkeys in the browser. Plain WebAuthn (no PRF: an
 * admin passkey opens nothing but the console), kept apart from the
 * Beryva wallet's passkeys (lib/beryva/keys/webauthn.ts).
 */
type Json = Record<string, unknown>;

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && Boolean(navigator.credentials);
}

const bytes = (v: ArrayBuffer | ArrayBufferView): Uint8Array =>
  v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

function rethrow(err: unknown): never {
  if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")) throw new Error("The passkey request was cancelled or timed out. Try again.");
  if (err instanceof DOMException && err.name === "InvalidStateError") throw new Error("That passkey is already set up for the console.");
  if (err instanceof DOMException && err.name === "SecurityError") throw new Error("Passkeys don't work on this address. Open the console on Beryl's own address and try again.");
  throw err instanceof Error ? err : new Error("The passkey didn't work. Try again.");
}

export async function createAdminPasskey(options: Json): Promise<Json> {
  const o = options as { challenge: string; user: { id: string; name: string; displayName: string }; excludeCredentials?: { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }[] } & Json;
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        ...(o as unknown as PublicKeyCredentialCreationOptions),
        challenge: fromB64u(o.challenge),
        user: { ...o.user, id: fromB64u(o.user.id) },
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
      },
    })) as PublicKeyCredential;
  } catch (err) {
    rethrow(err);
  }
  const att = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toB64u(bytes(cred.rawId)),
    type: "public-key",
    ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    clientExtensionResults: {},
    response: {
      clientDataJSON: toB64u(bytes(att.clientDataJSON)),
      attestationObject: toB64u(bytes(att.attestationObject)),
      transports: typeof att.getTransports === "function" ? att.getTransports() : [],
    },
  };
}

export async function getAdminPasskey(options: Json): Promise<Json> {
  const o = options as { challenge: string; allowCredentials?: { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }[] } & Json;
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        ...(o as unknown as PublicKeyCredentialRequestOptions),
        challenge: fromB64u(o.challenge),
        allowCredentials: (o.allowCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
      },
    })) as PublicKeyCredential;
  } catch (err) {
    rethrow(err);
  }
  const a = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64u(bytes(cred.rawId)),
    type: "public-key",
    ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    clientExtensionResults: {},
    response: {
      clientDataJSON: toB64u(bytes(a.clientDataJSON)),
      authenticatorData: toB64u(bytes(a.authenticatorData)),
      signature: toB64u(bytes(a.signature)),
      ...(a.userHandle ? { userHandle: toB64u(bytes(a.userHandle)) } : {}),
    },
  };
}
