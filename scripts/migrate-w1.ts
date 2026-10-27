/**
 * Phase W-1: one-time database change for wallet-only accounts.
 *
 *   npm run db:migrate-w1
 *
 * Accounts made with a wallet have no email. The users collection's
 * email_1 index was unique but not sparse, so it would count every
 * missing email as the same value and allow only one such account. This
 * rebuilds it as unique and sparse (the User model's definition). Safe to
 * run more than once. Prints only index names, never personal data.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { User } = await import("@/models/User");
  const { SignInWallet, WalletAuthNonce } = await import("@/models/SignInWallet");
  const { NameCache } = await import("@/models/beryva/NameCache");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase();
  const indexes = await User.collection.indexes();
  const email = indexes.find((i) => i.name === "email_1");
  if (email && !email.sparse) {
    await User.collection.dropIndex("email_1");
    console.log("Dropped the old email_1 index (not sparse).");
  }
  await User.syncIndexes();
  await Promise.all([SignInWallet.syncIndexes(), WalletAuthNonce.syncIndexes(), NameCache.syncIndexes()]);
  const after = (await User.collection.indexes()).find((i) => i.name === "email_1");
  console.log(`email_1: unique=${Boolean(after?.unique)} sparse=${Boolean(after?.sparse)}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Migration failed.");
  process.exit(1);
});
