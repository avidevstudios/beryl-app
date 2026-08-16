import { NextRequest } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { usernameSchema } from "@/validators/auth";
import { jsonOk } from "@/server/lib/api-response";

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("username") ?? "";
  const parsed = usernameSchema.safeParse(raw);
  if (!parsed.success) return jsonOk({ available: false, reason: parsed.error.errors[0]?.message });

  await connectToDatabase();
  const existing = await User.findOne({ username: parsed.data }).select("_id");
  return jsonOk({ available: !existing });
}
