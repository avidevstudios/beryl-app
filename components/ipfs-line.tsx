"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import type { PaidPostInfo, PostIpfsInfo } from "@/types/api";
import { cn } from "@/lib/utils";

/**
 * Phase W-2: "Stored on IPFS" on a Channels or Community post: the CID and
 * a gateway link, with what it means. A paid post's copies are encrypted.
 */
const shortCid = (cid: string) => `${cid.slice(0, 8)}…${cid.slice(-6)}`;

export function IpfsLine({ ipfs, paid, tone = "default", className }: { ipfs?: PostIpfsInfo | null; paid?: PaidPostInfo | null; tone?: "default" | "overlay"; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!ipfs) return null;
  const encrypted = ipfs.status === "private" && paid;
  const cid = encrypted ? paid.encryptedCids[0]?.cid : ipfs.metadataCid;
  const label =
    ipfs.status === "pinned"
      ? "Stored on IPFS"
      : encrypted
        ? "Stored on IPFS, encrypted"
        : ipfs.status === "pending"
          ? "Saving to IPFS…"
          : ipfs.status === "failed"
            ? "Not on IPFS yet"
            : null;
  if (!label) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex min-h-tap items-center gap-1.5 self-start text-xs",
          tone === "overlay" ? "text-white/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]" : "text-text-muted hover:text-text",
          className
        )}
      >
        <Database className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
        {cid && <code className="font-mono">{shortCid(cid)}</code>}
      </button>
      {open && (
        <Dialog title="Stored on IPFS" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3 p-4 text-sm text-text">
            <p>
              IPFS stores files by their content. The address below (a CID) always points to exactly these bytes, on any IPFS gateway. Beryl still shows the post from its own
              servers, which is faster.
            </p>
            {encrypted ? (
              <p>This is a paid post. Its files are on IPFS encrypted. Anyone can fetch them, but only Beryl can open them, and it does that only for the creator and for people who bought it on chain.</p>
            ) : null}
            <ul className="flex flex-col gap-2">
              {ipfs.metadataCid && ipfs.metadataUrl && <CidRow label="Post details (JSON)" cid={ipfs.metadataCid} url={ipfs.metadataUrl} />}
              {ipfs.files.map((f, i) => (
                <CidRow key={f.cid} label={`File ${i + 1}`} cid={f.cid} url={f.url} />
              ))}
              {encrypted && paid.encryptedCids.map((f, i) => <CidRow key={f.cid} label={`Encrypted file ${i + 1}`} cid={f.cid} url={f.url} />)}
            </ul>
            {ipfs.status === "pending" && <p className="text-text-muted">It&apos;s being saved now. Check back in a minute.</p>}
            {ipfs.status === "failed" && <p className="text-text-muted">Saving it didn&apos;t work this time. Beryl tries again later.</p>}
            <p className="text-text-muted">
              Deleting the post removes Beryl&apos;s copy from IPFS. Copies that other people or services saved can&apos;t be removed by anyone.
            </p>
          </div>
        </Dialog>
      )}
    </>
  );
}

function CidRow({ label, cid, url }: { label: string; cid: string; url: string }) {
  return (
    <li className="flex flex-col gap-0.5">
      <span className="text-xs text-text-muted">{label}</span>
      <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono text-xs text-accent-text underline-offset-4 hover:underline">
        {cid}
      </a>
    </li>
  );
}
