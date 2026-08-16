import { Types } from "mongoose";

export interface DecodedCursor {
  createdAt: Date;
  id: Types.ObjectId;
}

/**
 * Opaque cursor over a (createdAt DESC, _id DESC) sort — the pattern
 * documented in docs/database.md for Message pagination too. Encoding
 * both fields (not just _id) makes pagination correct even when many
 * rows share the same createdAt millisecond, which offset/skip pagination
 * and _id-only cursors both get wrong under concurrent writes.
 */
export function encodeCursor(createdAt: Date, id: Types.ObjectId): string {
  return Buffer.from(`${createdAt.toISOString()}|${id.toString()}`, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): DecodedCursor | null {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const separatorIndex = decoded.indexOf("|");
    if (separatorIndex === -1) return null;

    const iso = decoded.slice(0, separatorIndex);
    const idStr = decoded.slice(separatorIndex + 1);
    if (!iso || !idStr) return null;

    const createdAt = new Date(iso);
    if (Number.isNaN(createdAt.getTime())) return null;
    if (!Types.ObjectId.isValid(idStr)) return null;

    return { createdAt, id: new Types.ObjectId(idStr) };
  } catch {
    return null;
  }
}

/**
 * Mongo filter fragment for "strictly after this cursor" under a
 * (field DESC, _id DESC) sort — field defaults to "createdAt" (the
 * original Phase 4 use case: Follow, Message). Pass a different field
 * (e.g. "updatedAt") to paginate by a different recency signal, such as
 * the chat list's "most recently active conversation first" ordering.
 * Merge into your existing filter with $and if you have other conditions.
 */
export function cursorFilter(cursor: DecodedCursor, field: string = "createdAt"): Record<string, unknown> {
  return {
    $or: [
      { [field]: { $lt: cursor.createdAt } },
      { [field]: cursor.createdAt, _id: { $lt: cursor.id } },
    ],
  };
}
