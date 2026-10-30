/**
 * Phase W-2: the IPFS pinning service, behind one small interface so tests
 * use a fake and another service (Filebase, Storacha) could plug in later.
 *
 * Owner decision (2026-10-29): Pinata, called with plain fetch (no SDK).
 * Only the server talks to it: the JWT (PINATA_JWT) never reaches the
 * browser, and paid media must be encrypted here before it's pinned.
 */
export interface PinnedFile {
  cid: string;
  /** The service's own id for the pin (used to unpin). */
  pinId: string;
  size: number;
}

export interface IpfsPinner {
  readonly name: string;
  pin(file: { bytes: Uint8Array; name: string; mime: string }): Promise<PinnedFile>;
  unpin(pinId: string): Promise<void>;
}

export class IpfsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IpfsError";
  }
}

/** Pinata's v3 Files API: https://docs.pinata.cloud/api-reference/endpoint/upload-a-file */
export const PINATA_UPLOAD_URL = "https://uploads.pinata.cloud/v3/files";
export const PINATA_API_URL = "https://api.pinata.cloud/v3/files/public";

const TIMEOUT_MS = 60_000;

export function pinataPinner(jwt: string): IpfsPinner {
  const auth = { Authorization: `Bearer ${jwt}` };
  return {
    name: "Pinata",
    async pin(file) {
      const form = new FormData();
      form.append("file", new Blob([file.bytes], { type: file.mime }), file.name);
      form.append("network", "public");
      form.append("name", file.name);
      let res: Response;
      try {
        res = await fetch(PINATA_UPLOAD_URL, { method: "POST", headers: auth, body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        throw new IpfsError("Couldn't reach the IPFS pinning service.");
      }
      if (!res.ok) throw new IpfsError(`The IPFS pinning service refused the upload (${res.status}).`);
      const body = (await res.json().catch(() => null)) as { data?: { id?: string; cid?: string; size?: number } } | null;
      const d = body?.data;
      if (!d?.id || !d.cid) throw new IpfsError("The IPFS pinning service gave no CID.");
      return { cid: d.cid, pinId: d.id, size: d.size ?? file.bytes.length };
    },
    async unpin(pinId) {
      let res: Response;
      try {
        res = await fetch(`${PINATA_API_URL}/${encodeURIComponent(pinId)}`, { method: "DELETE", headers: auth, signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        throw new IpfsError("Couldn't reach the IPFS pinning service.");
      }
      // Already gone counts as unpinned.
      if (!res.ok && res.status !== 404) throw new IpfsError(`The IPFS pinning service refused to unpin (${res.status}).`);
    },
  };
}

let override: IpfsPinner | null | undefined;

/** The configured pinner, or null when IPFS isn't set up (PINATA_JWT empty). */
export function ipfsPinner(): IpfsPinner | null {
  if (override !== undefined) return override;
  const jwt = process.env.PINATA_JWT?.trim();
  return jwt ? pinataPinner(jwt) : null;
}

export function setIpfsPinnerForTests(fake: IpfsPinner | null | undefined) {
  override = fake;
}

/** The public gateway for "Stored on IPFS" links. Any gateway serves any CID. */
export function ipfsGatewayBase(): string {
  const configured = process.env.IPFS_GATEWAY_URL?.trim().replace(/\/+$/, "");
  return configured && /^https:\/\/[a-z0-9.-]+$/i.test(configured) ? configured : "https://ipfs.io";
}

export function gatewayUrl(cid: string): string {
  return `${ipfsGatewayBase()}/ipfs/${cid}`;
}
