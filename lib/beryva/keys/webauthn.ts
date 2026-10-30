"use client";

import { fromB64u, toB64u } from "@/lib/beryva/keys/bytes";

/**
 * Phase I-4: passkeys in the browser, with the PRF extension
 * (docs/beryva-key-design.md 4.1). The responses sent to the server never
 * include the PRF output: it stays in the browser and goes straight to the
 * key worker.
 */
type Json = Record<string, unknown>;

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && Boolean(navigator.credentials);
}

export class PasskeyCancelledError extends Error {
  constructor() {
    super("The passkey request was cancelled or timed out.");
    this.name = "PasskeyCancelledError";
  }
}

const bytes = (v: ArrayBuffer | ArrayBufferView): Uint8Array =>
  v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

function prfFirst(cred: PublicKeyCredential): { enabled: boolean; first: Uint8Array | null } {
  const ext = cred.getClientExtensionResults() as { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } } };
  const first = ext.prf?.results?.first;
  return { enabled: Boolean(ext.prf?.enabled || first), first: first ? bytes(first).slice() : null };
}

function rethrow(err: unknown): never {
  if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")) throw new PasskeyCancelledError();
  if (err instanceof DOMException && err.name === "InvalidStateError") throw new Error("This passkey is already set up for your BitKorra wallet.");
  if (err instanceof DOMException && err.name === "SecurityError") throw new Error("Passkeys don't work on this address. Open BitKorra on its own address (or localhost) and try again.");
  throw err instanceof Error ? err : new Error("The passkey didn't work. Try again.");
}

/** Register a passkey, and get its PRF output where the device supports it. */
export async function createPasskey(options: Json, prfSalt: string): Promise<{ response: Json; prf: Uint8Array | null }> {
  const o = options as {
    challenge: string;
    user: { id: string; name: string; displayName: string };
    excludeCredentials?: { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }[];
  } & Json;
  const salt = fromB64u(prfSalt);
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        ...(o as unknown as PublicKeyCredentialCreationOptions),
        challenge: fromB64u(o.challenge),
        user: { ...o.user, id: fromB64u(o.user.id) },
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
        extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential;
  } catch (err) {
    rethrow(err);
  }
  const att = cred.response as AuthenticatorAttestationResponse;
  const response: Json = {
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
  let { enabled, first } = prfFirst(cred);
  // Some devices only give PRF output when the passkey is used, not when it's made.
  if (enabled && !first) {
    try {
      const again = (await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ id: bytes(cred.rawId).slice(), type: "public-key" }],
          userVerification: "required",
          rpId: (o as { rp?: { id?: string } }).rp?.id,
          extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
        },
      })) as PublicKeyCredential;
      first = prfFirst(again).first;
    } catch {
      first = null;
    }
  }
  return { response, prf: first };
}

/** Use a passkey; returns its response for the server and its PRF output for the worker. */
export async function getPasskey(options: Json, prfSalts: Record<string, string>): Promise<{ response: Json; prf: Uint8Array | null }> {
  const o = options as { challenge: string; allowCredentials?: { id: string; type: "public-key"; transports?: AuthenticatorTransport[] }[] } & Json;
  const evalByCredential = Object.fromEntries(Object.entries(prfSalts).map(([id, salt]) => [id, { first: fromB64u(salt) }]));
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        ...(o as unknown as PublicKeyCredentialRequestOptions),
        challenge: fromB64u(o.challenge),
        allowCredentials: (o.allowCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
        extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential;
  } catch (err) {
    rethrow(err);
  }
  const a = cred.response as AuthenticatorAssertionResponse;
  const response: Json = {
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
  return { response, prf: prfFirst(cred).first };
}
