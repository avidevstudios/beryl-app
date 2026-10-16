import { Schema, model, models, Types, type Document, type Model } from "mongoose";
import { SONG_LICENCE_TYPES, type SongLicenceType } from "@/lib/song-config";

/**
 * Phase C-3: the song library for Channels posts and statuses. Songs are only
 * added by the owner's import command (scripts/import-songs.ts), never by
 * users, and every song carries its licence record. A disabled song stops
 * playing everywhere: posts and statuses that used it fall back to their
 * original sound.
 */

export interface ISongLicence {
  type: SongLicenceType;
  /** Where the song came from (label, artist, library, site). */
  source: string;
  /** Proof: contract or licence number, invoice, URL of the licence. */
  reference: string;
  /** Who granted the rights. */
  grantedBy: string;
  grantedAt: Date;
  /** Any limits: territory, end date, attribution text, "none". */
  limits: string;
}

export interface ISong extends Document {
  _id: Types.ObjectId;
  title: string;
  artist: string;
  titleLower: string;
  artistLower: string;
  audio: { url: string; publicId: string };
  cover?: { url: string; publicId: string };
  durationSeconds: number;
  licence: ISongLicence;
  status: "active" | "disabled";
  /** Posts and statuses that used it (moves with them being created and deleted). */
  useCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const assetSchema = new Schema({ url: { type: String, required: true }, publicId: { type: String, required: true } }, { _id: false });

const licenceSchema = new Schema<ISongLicence>(
  {
    type: { type: String, enum: SONG_LICENCE_TYPES, required: true },
    source: { type: String, required: true, trim: true, minlength: 2 },
    reference: { type: String, required: true, trim: true, minlength: 2 },
    grantedBy: { type: String, required: true, trim: true, minlength: 2 },
    grantedAt: { type: Date, required: true },
    limits: { type: String, required: true, trim: true, minlength: 1 },
  },
  { _id: false }
);

const songSchema = new Schema<ISong>(
  {
    title: { type: String, required: true, maxlength: 120 },
    artist: { type: String, required: true, maxlength: 120 },
    titleLower: { type: String, required: true },
    artistLower: { type: String, required: true },
    audio: { type: assetSchema, required: true },
    cover: { type: assetSchema },
    durationSeconds: { type: Number, required: true, min: 1 },
    licence: { type: licenceSchema, required: true },
    status: { type: String, enum: ["active", "disabled"], default: "active" },
    useCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);
songSchema.index({ titleLower: 1, artistLower: 1 }, { unique: true });
songSchema.index({ status: 1, useCount: -1, _id: -1 });

export const Song: Model<ISong> = models.Song || model<ISong>("Song", songSchema);

/** The song on a post or status: which one, which part, how loud. */
export interface ISongChoice {
  songId: Types.ObjectId;
  startSeconds: number;
  clipSeconds: number;
  songVolume: number;
  originalVolume: number;
}

export const songChoiceSchema = new Schema<ISongChoice>(
  {
    songId: { type: Schema.Types.ObjectId, ref: "Song", required: true },
    startSeconds: { type: Number, required: true, min: 0 },
    clipSeconds: { type: Number, required: true, min: 15, max: 60 },
    songVolume: { type: Number, required: true, min: 0, max: 1 },
    originalVolume: { type: Number, required: true, min: 0, max: 1 },
  },
  { _id: false }
);
