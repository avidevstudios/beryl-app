/**
 * Phase 9 — generates an ES256 (EC P-256) key pair for Supabase Realtime
 * authorization, using `jose` (already a dependency). Run it yourself:
 *
 *   npx tsx scripts/generate-realtime-signing-key.ts
 *
 * It prints ONE private JWK (JSON, with a `kid`). Use the SAME JSON twice:
 *   1. Supabase dashboard → Project Settings → JWT Keys → create a standby
 *      key → import / paste this private key → then "Rotate keys" so it
 *      becomes the CURRENT key (only current/previously-used keys verify).
 *   2. .env.local → SUPABASE_REALTIME_JWT_PRIVATE_KEY='<the JSON on one line>'
 *
 * It's a secret: never commit it or paste it anywhere else. Nothing is
 * written to disk by this script.
 */
import { randomUUID } from "crypto";
import { exportJWK, generateKeyPair } from "jose";

async function main() {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  const jwk = await exportJWK(privateKey);
  const out = { ...jwk, kid: randomUUID(), alg: "ES256", use: "sig", key_ops: ["sign", "verify"] };
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(out));
}

void main();
