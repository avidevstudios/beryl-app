/**
 * Phase A-1: the only way to make or remove an admin. There is no sign-up
 * and no route for it.
 *
 *   npm run admin:grant <email> <role>    (owner, compliance, support or moderator)
 *   npm run admin:revoke <email>
 *   npm run admin:list
 *
 * The person signs up in Beryl first (email code). Granting someone with no
 * passkey or authenticator yet prints a one-time setup code (24 hours):
 * give it to them in person or over a channel you trust. They open /admin,
 * type it in and set up a passkey or an authenticator app. Revoking removes
 * the role, their admin passkeys and authenticator, and ends their admin
 * sessions at once. Every grant and revoke is in the admin audit log.
 *
 * Needs MONGODB_URI (.env.local). Prints no keys.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const [command, email, role] = process.argv.slice(2);
  const mongoose = (await import("mongoose")).default;
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { grantAdmin, revokeAdmin } = await import("@/server/admin/auth.service");
  await connectToDatabase();
  try {
    if (command === "grant") {
      if (!email || !role) throw new Error("Usage: npm run admin:grant <email> <role>");
      const r = await grantAdmin(email, role);
      if (!r.ok) throw new Error(r.message);
      console.log(`${r.email} is now an admin (${r.role}).`);
      if (r.setupCode) {
        console.log(`One-time setup code (works for 24 hours, once): ${r.setupCode}`);
        console.log("They open /admin while signed in to Beryl, enter it, and set up a passkey or an authenticator app.");
      } else {
        console.log("They already have a passkey or authenticator app for the console.");
      }
    } else if (command === "revoke") {
      if (!email) throw new Error("Usage: npm run admin:revoke <email>");
      const r = await revokeAdmin(email);
      if (!r.ok) throw new Error(r.message);
      console.log(`${email} is no longer an admin. Their admin sessions ended and their admin passkeys and authenticator were removed.`);
    } else if (command === "list") {
      const { AdminUser } = await import("@/models/admin/AdminUser");
      const { User } = await import("@/models/User");
      const rows = await AdminUser.find({ revokedAt: null }).lean();
      const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select("email username").lean();
      const byId = new Map(users.map((u) => [u._id.toString(), u]));
      if (rows.length === 0) console.log("No admins yet.");
      for (const r of rows) {
        const u = byId.get(r.userId.toString());
        console.log(`${r.role.padEnd(11)} ${u?.email ?? "(account gone)"} @${u?.username ?? "?"} since ${r.grantedAt.toISOString().slice(0, 10)}`);
      }
    } else {
      throw new Error("Usage: npm run admin:grant <email> <role> | npm run admin:revoke <email> | npm run admin:list");
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
