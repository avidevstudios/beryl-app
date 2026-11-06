import { Types, type Model } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Chat, computeParticipantsKey } from "@/models/Chat";
import { Message } from "@/models/Message";
import { Group, GroupMember } from "@/models/Group";
import { Status } from "@/models/Status";
import { Follow, Friendship } from "@/models/Relationship";
import { Community, CommunityMember, CommunityPost } from "@/models/Community";
import { Notification } from "@/models/Misc";
import { ChannelProfile } from "@/models/ChannelProfile";
import { DemoSlot, type IDemoSlot } from "@/models/demo/DemoSlot";
import { STATUS_LIFETIME_HOURS } from "@/lib/status-config";
import { CAST, type CastIds, type CastKey } from "@/server/demo/cast";

/**
 * Phase DEMO: what a new demo visitor finds, written straight to the
 * database in one go (well under a second): friends in the demo cast, two
 * chats and a group with recent messages, the cast's statuses, a community
 * with posts (and, when the pool is set up, the cast's paid post that this
 * visitor's wallet can unlock), and a few notifications.
 *
 * Messages and posts are written in the past (minutes to hours ago) so the
 * lists read like a real day. The wallet's history isn't written here: it
 * comes from the networks (real transactions of the visitor's pool wallet).
 */
const MIN = 60_000;

type Line = { from: CastKey | "me"; text: string; minutesAgo: number };

const KEMI_CHAT: Line[] = [
  { from: "kemi", text: "Hey! Did you open the BitKorra link I sent?", minutesAgo: 52 },
  { from: "me", text: "Opening it now.", minutesAgo: 50 },
  { from: "kemi", text: "The Wallet tab has test coins in it. Send me a little SOL to see how it works, it costs nothing real.", minutesAgo: 49 },
  { from: "kemi", text: "Your wallet has its own .korra name too. Mine shows on my profile.", minutesAgo: 47 },
];

const DAYO_CHAT: Line[] = [
  { from: "dayo", text: "Still on for Saturday?", minutesAgo: 190 },
  { from: "me", text: "Yes. 4pm at the usual pitch?", minutesAgo: 185 },
  { from: "dayo", text: "Perfect. I'll bring the speaker.", minutesAgo: 170 },
];

const GROUP_CHAT: Line[] = [
  { from: "ada", text: "Who's bringing food on Saturday?", minutesAgo: 140 },
  { from: "kemi", text: "I can do jollof.", minutesAgo: 138 },
  { from: "dayo", text: "Drinks are on me.", minutesAgo: 131 },
  { from: "ada", text: "I'll split the pitch fee in test USDC once we know the total.", minutesAgo: 95 },
];

const STATUSES: { from: CastKey; text: string; color: string }[] = [
  { from: "tolu", text: "New print drop on Sunday. Paid posts unlock the full-size photo.", color: "#1F2937" },
  { from: "ada", text: "Shipped a devnet program today. All tests green on the first run, for once.", color: "#0F766E" },
  { from: "kemi", text: "Coffee, then a design review. Wish me luck.", color: "#C2410C" },
];

const COMMUNITY_POSTS: { from: CastKey | "me"; text: string; minutesAgo: number }[] = [
  { from: "tolu", text: "Welcome in. Share what you're making this week. Tips go straight to the creator's own wallet.", minutesAgo: 600 },
  { from: "ada", text: "Wrote a small Anchor program that splits rent between flatmates. Happy to share the repo if anyone wants to read Rust on a Sunday.", minutesAgo: 420 },
  { from: "kemi", text: "Two versions of a checkout screen: one shows the network fee up front, one shows it on review. Which would you trust more?", minutesAgo: 240 },
  { from: "me", text: "Hello from the demo. Just joined.", minutesAgo: 5 },
];

/** Inserts with the given times (Mongoose would stamp "now" on create). Validates each document first. */
async function insertBackdated<T>(model: Model<T>, docs: Record<string, unknown>[]): Promise<void> {
  if (docs.length === 0) return;
  const built = docs.map((d) => new model(d));
  for (const b of built) await b.validate();
  await model.collection.insertMany(built.map((b) => b.toObject({ depopulate: true }) as Record<string, unknown>));
}

function at(now: Date, minutesAgo: number): Date {
  return new Date(now.getTime() - minutesAgo * MIN);
}

export async function seedVisitor(p: { visitorId: Types.ObjectId; cast: CastIds; slot: IDemoSlot | null; now?: Date }): Promise<{ communityId: Types.ObjectId }> {
  await connectToDatabase();
  const now = p.now ?? new Date();
  const me = p.visitorId;
  const who = (k: CastKey | "me") => (k === "me" ? me : p.cast[k]);

  // Friends with every cast member: follows both ways and the friendship row.
  const castIds = Object.values(p.cast);
  await insertBackdated(Follow, [
    ...castIds.map((c) => ({ followerId: me, followingId: c, createdAt: at(now, 600) })),
    ...castIds.map((c) => ({ followerId: c, followingId: me, createdAt: at(now, 600) })),
  ]);
  await insertBackdated(
    Friendship,
    castIds.map((c) => {
      const [a, b] = me.toString() < c.toString() ? [me, c] : [c, me];
      return { userAId: a, userBId: b, createdAt: at(now, 600) };
    })
  );
  await ChannelProfile.updateMany({ userId: { $in: castIds } }, { $inc: { followerCount: 1, followingCount: 1 } });

  // Two chats.
  for (const [other, lines] of [
    ["kemi", KEMI_CHAT],
    ["dayo", DAYO_CHAT],
  ] as const) {
    const otherId = p.cast[other];
    const chatId = new Types.ObjectId();
    const messages = lines.map((l) => ({
      _id: new Types.ObjectId(),
      chatId,
      senderId: who(l.from),
      type: "text",
      text: l.text,
      createdAt: at(now, l.minutesAgo),
      updatedAt: at(now, l.minutesAgo),
      deliveryReceipts: l.from === "me" ? [{ userId: otherId, at: at(now, l.minutesAgo) }] : [],
      readReceipts: l.from === "me" ? [{ userId: otherId, at: at(now, l.minutesAgo - 1) }] : [],
    }));
    const last = messages[messages.length - 1]!;
    const unread = lines.slice().reverse().findIndex((l) => l.from === "me");
    await insertBackdated(Chat, [
      {
        _id: chatId,
        participantIds: [me, otherId],
        participantsKey: computeParticipantsKey(me, otherId),
        lastMessage: { messageId: last._id, text: last.text, type: "text", senderId: last.senderId, createdAt: last.createdAt },
        unreadCounts: { [me.toString()]: unread === -1 ? lines.length : unread, [otherId.toString()]: 0 },
        createdAt: messages[0]!.createdAt,
        updatedAt: last.createdAt,
      },
    ]);
    await insertBackdated(Message, messages);
  }

  // A group with three of the cast.
  const groupId = new Types.ObjectId();
  const groupMessages = GROUP_CHAT.map((l) => ({ _id: new Types.ObjectId(), groupId, senderId: who(l.from), type: "text", text: l.text, createdAt: at(now, l.minutesAgo), updatedAt: at(now, l.minutesAgo) }));
  const lastGroup = groupMessages[groupMessages.length - 1]!;
  const members: Types.ObjectId[] = [p.cast.ada, p.cast.kemi, p.cast.dayo, me];
  await insertBackdated(Group, [
    {
      _id: groupId,
      name: "Saturday football",
      description: "Pitch, food and who owes what.",
      createdBy: p.cast.ada,
      memberCount: members.length,
      lastMessage: { messageId: lastGroup._id, text: lastGroup.text, type: "text", senderId: lastGroup.senderId, createdAt: lastGroup.createdAt },
      createdAt: at(now, 2000),
      updatedAt: lastGroup.createdAt,
    },
  ]);
  await insertBackdated(
    GroupMember,
    members.map((u) => ({ groupId, userId: u, role: u.equals(p.cast.ada) ? "admin" : "member", unreadCount: u.equals(me) ? GROUP_CHAT.length : 0, joinedAt: at(now, 2000) }))
  );
  await insertBackdated(Message, groupMessages);

  // The cast's statuses, shared by every visitor (their audience is friends). Made again once they're old.
  await ensureCastStatuses(p.cast, now);

  // A community of the visitor's own (so no other visitor can ever find it: realm.ts hides visitors from each other), Tolu moderating.
  const communityId = new Types.ObjectId();
  const owner = me;
  const posts = COMMUNITY_POSTS.map((c) => ({
    _id: new Types.ObjectId(),
    communityId,
    authorId: who(c.from),
    kind: "post",
    text: c.text,
    createdAt: at(now, c.minutesAgo),
    updatedAt: at(now, c.minutesAgo),
    ipfs: null,
  }));
  // Tolu's paid post: one photo, registered on Solana devnet once by the pool setup (server/demo/pool-setup.service.ts).
  // Each visitor gets their own copy of the post pointing at that one paid post, so unlocking it is a real purchase.
  const paid = await DemoSlot.findOne({ kind: "cast", index: CAST.find((c) => c.key === "tolu")!.slot }).select("paidPost").lean();
  const original = paid?.paidPost ? await CommunityPost.findById(paid.paidPost.postId).select("text mediaKind media").lean() : null;
  if (paid?.paidPost && original) {
    posts.splice(1, 0, {
      _id: new Types.ObjectId(),
      communityId,
      authorId: p.cast.tolu,
      kind: "post",
      text: original.text ?? "",
      mediaKind: original.mediaKind,
      media: original.media,
      createdAt: at(now, 500),
      updatedAt: at(now, 500),
      ipfs: null,
      paidPostId: paid.paidPost.paidPostId,
    } as (typeof posts)[number]);
  }
  await insertBackdated(Community, [
    {
      _id: communityId,
      name: "Lagos makers (demo)",
      nameLower: "lagos makers (demo)",
      slug: `demo-${me.toString()}`,
      description: "Your demo community: photographers, designers and developers sharing what they make. Only you and the demo cast can see it.",
      topic: "design",
      rules: [{ title: "Be kind", details: "Critique the work, not the person." }],
      joinType: "open",
      ownerId: owner,
      memberCount: 5,
      postCount: posts.length,
      createdAt: at(now, 3000),
      updatedAt: at(now, 5),
    },
  ]);
  await insertBackdated(
    CommunityMember,
    [p.cast.tolu, p.cast.ada, p.cast.kemi, p.cast.dayo, me].map((u) => ({
      communityId,
      userId: u,
      role: u.equals(me) ? "owner" : u.equals(p.cast.tolu) ? "moderator" : "member",
      status: "active",
      rulesAcceptedAt: at(now, 600),
      createdAt: at(now, u.equals(me) ? 10 : 3000),
      updatedAt: at(now, u.equals(me) ? 10 : 3000),
    }))
  );
  await insertBackdated(CommunityPost, posts);

  // A few notifications: new friends.
  await insertBackdated(
    Notification,
    (["kemi", "ada"] as const).map((k, i) => ({
      userId: me,
      actorId: p.cast[k],
      type: "friendship",
      dedupeKey: `demo:${me.toString()}:friendship:${p.cast[k].toString()}`,
      read: false,
      createdAt: at(now, 55 - i * 3),
    }))
  );

  return { communityId };
}

async function ensureCastStatuses(cast: CastIds, now: Date): Promise<void> {
  // Keep at least 12 hours of life on them, so a visitor of the next 24 hours always sees some.
  const freshUntil = new Date(now.getTime() + 12 * 60 * MIN);
  for (const s of STATUSES) {
    const live = await Status.exists({ authorId: cast[s.from], expiresAt: { $gt: freshUntil } });
    if (live) continue;
    await Status.create({
      authorId: cast[s.from],
      type: "text",
      text: s.text,
      backgroundColor: s.color,
      privacy: "friends",
      expiresAt: new Date(now.getTime() + STATUS_LIFETIME_HOURS * 60 * MIN),
    });
  }
}
