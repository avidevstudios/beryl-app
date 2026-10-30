import { timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * Phase S-1: health checks for the public test-network launch.
 *
 * - /api/health: the process answers (no database, cheap: for uptime pings).
 * - /api/health/ready: the database answers and the settings this app needs
 *   are present. Anyone gets ok / not ok per check; only a caller with the
 *   cron secret also gets the names of missing settings. Values are never shown.
 */

const COMMON_ENV = [
  "MONGODB_URI",
  // Signs sessions. A different value per app, so a session made on one can't be used on the other.
  "AUTH_SECRET",
  "NEXT_PUBLIC_APP_URL",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_REALTIME_JWT_PRIVATE_KEY",
  "CRON_SECRET",
  "IPFS_CONTENT_KEY",
  "BERYVA_ENABLED",
];

/** What each app can't run without (docs/DEPLOY.md lists every setting, with the optional ones). */
export const REQUIRED_ENV: Record<AppBrand, string[]> = {
  beryl: [...COMMON_ENV, "NEXT_PUBLIC_BITKORRA_URL", "PINATA_JWT"],
  bitkorra: [
    ...COMMON_ENV,
    "NEXT_PUBLIC_BERYL_URL",
    "BERYVA_SEPOLIA_RPC_URL",
    "BERYVA_SOLANA_RPC_URL",
    "BERYVA_OPRF_KEY_ENCRYPTION_KEY",
    "BERYVA_ORIGIN",
    "BERYVA_RP_ID",
    "ADMIN_ORIGIN",
    "ADMIN_RP_ID",
    "ALCHEMY_API_KEY",
    "COINGECKO_API_KEY",
    "PINATA_JWT",
  ],
};

export function missingEnv(brand: AppBrand = APP_BRAND, env: Record<string, string | undefined> = process.env): string[] {
  return REQUIRED_ENV[brand].filter((name) => !env[name]?.trim());
}

/** A bearer secret check that takes the same time whatever was sent. Secrets under 32 characters never match. */
export function bearerMatches(header: string | null, secret: string | undefined): boolean {
  const want = secret?.trim();
  if (!want || want.length < 32) return false;
  const given = header?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface Readiness {
  ok: boolean;
  app: AppBrand;
  checks: { database: "ok" | "failed"; config: "ok" | "incomplete" };
  missing?: string[];
}

async function databaseAnswers(): Promise<boolean> {
  try {
    await connectToDatabase();
    const db = mongoose.connection.db;
    if (!db) return false;
    await db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

export async function readiness(opts: { showMissing: boolean }): Promise<Readiness> {
  const [dbOk, missing] = await Promise.all([databaseAnswers(), Promise.resolve(missingEnv())]);
  return {
    ok: dbOk && missing.length === 0,
    app: APP_BRAND,
    checks: { database: dbOk ? "ok" : "failed", config: missing.length === 0 ? "ok" : "incomplete" },
    ...(opts.showMissing ? { missing } : {}),
  };
}
