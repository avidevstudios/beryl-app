import { Schema } from "mongoose";

/**
 * Phase W-2: a Channels or Community post's copy on IPFS. Cloudinary still
 * delivers the post (fast, with thumbnails); IPFS keeps a content-addressed
 * copy of each file and a small metadata JSON, pinned through the pinning
 * service (server/services/ipfs). Deleting the post unpins them; copies
 * other people pinned can't be removed by anyone.
 *
 * - `pending`: queued after posting; `pinned`: every file and the metadata
 *   are pinned; `failed`: the last try failed (`error`), retried by
 *   `npm run ipfs:backfill`; `unpinned`: the post was deleted;
 *   `private`: a paid post, whose files are on IPFS encrypted (PaidPost)
 *   and never listed here.
 */
export interface IPostIpfsFile {
  cid: string;
  pinId: string;
  mime: string;
  size: number;
}

export interface IPostIpfs {
  status: "pending" | "pinned" | "failed" | "unpinned" | "private";
  metadataCid?: string | null;
  metadataPinId?: string | null;
  files: IPostIpfsFile[];
  pinnedAt?: Date | null;
  error?: string | null;
  tries: number;
}

const fileSchema = new Schema<IPostIpfsFile>(
  {
    cid: { type: String, required: true, maxlength: 100 },
    pinId: { type: String, required: true, maxlength: 100 },
    mime: { type: String, required: true, maxlength: 80 },
    size: { type: Number, required: true },
  },
  { _id: false }
);

export const postIpfsSchema = new Schema<IPostIpfs>(
  {
    status: { type: String, enum: ["pending", "pinned", "failed", "unpinned", "private"], required: true },
    metadataCid: { type: String, default: null, maxlength: 100 },
    metadataPinId: { type: String, default: null, maxlength: 100 },
    files: { type: [fileSchema], default: [] },
    pinnedAt: { type: Date, default: null },
    error: { type: String, default: null, maxlength: 300 },
    tries: { type: Number, default: 0 },
  },
  { _id: false }
);
