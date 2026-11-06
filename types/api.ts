// These interfaces mirror the JSON shapes returned by the API routes.
// They're intentionally NOT imported from server/services/profile.service.ts —
// that module pulls in mongoose and next/headers, which can't run in a
// client component. Keep these in sync with the route handlers by hand;
// each route file comments back to this file where relevant.

import type { AttachmentView } from "@/types/media";

export interface CurrentUser {
  userId: string;
  email: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  hasChannel: boolean;
  /** Phase 8 — the viewer's own verified number (E.164), or null. Only ever returned to the account owner. */
  phoneNumber: string | null;
  phoneVerified: boolean;
  privacy: {
    findByPhone: "everyone" | "contacts" | "nobody";
    findByUsername: "everyone" | "nobody";
    whoCanMessage: "everyone" | "contacts" | "friends";
    whoCanSeeLastSeen: "everyone" | "contacts" | "nobody";
    whoCanSeeStatus: "everyone" | "contacts" | "friends" | "custom";
  };
  /** Phase DEMO: a "Try the demo" account, deleted at `expiresAt`. Null for real accounts. */
  demo?: { expiresAt: string } | null;
}

export interface MeResponse {
  user: CurrentUser;
  channelProfile: ChannelProfileSummary | null;
}

export interface PersonalProfileSummary {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  isOnline: boolean | null;
  lastSeenAt: string | null;
  /** Phase W-1: their name.beryl, verified on the server. */
  verifiedName?: string | null;
  relationship: {
    isSelf: boolean;
    isFollowing: boolean;
    isFollowedBy: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export interface ChannelProfileSummary {
  userId: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  followerCount: number;
  followingCount: number;
  videoCount: number;
  /** Phase W-1: their name.beryl, verified on the server. */
  verifiedName?: string | null;
  relationship?: {
    isSelf: boolean;
    isFollowing: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export interface PhoneSearchResult {
  found: boolean;
  profile?: {
    userId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    bio: string | null;
  };
}

export interface UsernameSearchResult {
  found: boolean;
  channelProfile?: ChannelProfileSummary;
}

export interface FollowListItem {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  hasChannel: boolean;
  relationship: {
    isSelf: boolean;
    isFollowing: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export interface FollowListPage {
  items: FollowListItem[];
  nextCursor: string | null;
}

export interface FollowResponse {
  isFollowing: boolean;
  isFriend?: boolean;
}

/** Phase 10 — the quote above a reply. A deleted original keeps only its id. */
export interface ReplyPreview {
  messageId: string;
  senderId: string | null;
  type: string | null;
  text: string | null;
  isDeleted: boolean;
}

export interface Reaction {
  userId: string;
  emoji: string;
}

/** Phase I-5: a crypto payment in a chat (its live status comes from Beryva). */
export interface PaymentRef {
  paymentId: string;
  recipientId: string;
  asset: "ETH" | "USDC" | "SOL" | "BTC";
  /** Base units, decimal string. */
  amount: string;
}

export interface MessageView {
  messageId: string;
  chatId: string;
  senderId: string;
  type: string;
  text: string | null;
  attachments: AttachmentView[];
  createdAt: string;
  editedAt: string | null;
  deliveredTo: string[];
  readBy: string[];
  /** Phase 10 — deleted for everyone: text/attachments/reactions/replyTo are emptied by the server. */
  isDeleted: boolean;
  isForwarded: boolean;
  replyTo: ReplyPreview | null;
  /** Phase 13a — a reply to a status (private chats only). */
  statusReply?: StatusReplyQuote | null;
  /** Phase I-5 */
  payment?: PaymentRef | null;
  reactions: Reaction[];
}

export interface MessagePage {
  items: MessageView[];
  nextCursor: string | null;
}

export interface ChatListItem {
  chatId: string;
  otherUser: {
    userId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    isOnline: boolean | null;
    /** Phase 9 — null when hidden from this viewer. */
    lastSeenAt: string | null;
  };
  lastMessage: {
    text: string | null;
    type: string;
    senderId: string;
    createdAt: string;
    isMine: boolean;
    /** Phase 10 — deleted for everyone (absent = false). */
    isDeleted?: boolean;
  } | null;
  unreadCount: number;
  canMessage: boolean;
  /** Phase 11 (absent = false). */
  isMuted?: boolean;
  updatedAt: string;
}

export interface ChatListPage {
  items: ChatListItem[];
  nextCursor: string | null;
}

export interface ChatMetadata {
  chatId: string;
  otherUser: ChatListItem["otherUser"];
  canMessage: boolean;
}

export interface GroupMessageView {
  messageId: string;
  groupId: string;
  senderId: string;
  type: string;
  text: string | null;
  attachments: AttachmentView[];
  createdAt: string;
  editedAt: string | null;
  deliveredTo: string[];
  readBy: string[];
  /** Phase 10 — deleted for everyone: text/attachments/reactions/replyTo are emptied by the server. */
  isDeleted: boolean;
  isForwarded: boolean;
  replyTo: ReplyPreview | null;
  /** Phase 13a — a reply to a status (private chats only). */
  statusReply?: StatusReplyQuote | null;
  /** Phase I-5 */
  payment?: PaymentRef | null;
  reactions: Reaction[];
}

export interface GroupMessagePage {
  items: GroupMessageView[];
  nextCursor: string | null;
}

export interface GroupListItem {
  groupId: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number;
  lastMessage: {
    text: string | null;
    type: string;
    senderId: string;
    createdAt: string;
    isMine: boolean;
    /** Phase 10 — deleted for everyone (absent = false). */
    isDeleted?: boolean;
  } | null;
  unreadCount: number;
  /** Phase 11 (absent = false). */
  isMuted?: boolean;
  updatedAt: string;
}

export interface GroupListPage {
  items: GroupListItem[];
  nextCursor: string | null;
}

export interface GroupInfo {
  groupId: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  memberCount: number;
  permissions: {
    whoCanSendMessages: "all" | "admins";
    whoCanChangeInfo: "all" | "admins";
    whoCanAddMembers: "all" | "admins";
    approveNewMembers: boolean;
  };
  viewerRole: "admin" | "member";
  isCreator: boolean;
  canSendMessages: boolean;
  /** Mirrors canChangeGroupInfo — gates name/description/avatar edits in the UI (the server enforces it independently). */
  canChangeInfo: boolean;
  /** Phase 8 — mirrors canAddGroupMembers; UI visibility only (the server enforces it). */
  canAddMembers: boolean;
  createdAt: string;
}

export interface GroupMember {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  role: "admin" | "member";
  isSelf: boolean;
  joinedAt: string;
}

// Phase 10 — message actions (mirrors server/services/message-actions.service.ts).

export interface ReceiptPerson {
  userId: string;
  name: string;
  avatarUrl: string | null;
  /** null for receipts recorded before Phase 10 (known, but untimed). */
  at: string | null;
}

export type MessageInfo =
  | {
      kind: "chat";
      messageId: string;
      sentAt: string;
      deliveredAt: string | null;
      readAt: string | null;
      delivered: boolean;
      read: boolean;
    }
  | {
      kind: "group";
      messageId: string;
      sentAt: string;
      readBy: ReceiptPerson[];
      deliveredTo: ReceiptPerson[];
    };

export type ForwardTargetResult =
  | { kind: "chat" | "group"; id: string; ok: true; messageId: string }
  | { kind: "chat" | "group"; id: string; ok: false; reason: string };

// Phase 11 — unified chats list + notifications (mirrors inbox.service.ts / notification.service.ts).

export type InboxFilter = "all" | "unread" | "groups";

export interface InboxItem {
  kind: "chat" | "group";
  id: string;
  name: string;
  avatarUrl: string | null;
  isOnline: boolean | null;
  lastMessage: ChatListItem["lastMessage"];
  unreadCount: number;
  isMuted: boolean;
  canMessage: boolean | null;
  memberCount: number | null;
  otherUserId: string | null;
  /** Phase 12c — groups: the call going on there right now. */
  activeCall?: { callId: string; type: "voice" | "video"; participantCount: number } | null;
  updatedAt: string;
  href: string;
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

/** Payload of inbox:update on user:{id}. */
export interface InboxUpdate {
  kind: "chat" | "group";
  id: string;
  reason: "message" | "read" | "created" | "added" | "removed" | "updated" | "muted";
  message?: {
    messageId: string;
    senderId: string;
    senderName: string;
    conversationName: string;
    preview: string;
    muted: boolean;
  };
}

export type AppNotificationType =
  | "follow"
  | "friendship"
  | "group_added"
  | "group_admin"
  | "message_reaction"
  | "group_join_request"
  | "group_join_approved"
  | "missed_call"
  | "missed_group_call"
  | "video_like"
  | "video_comment"
  | "community_reply"
  | "community_like"
  | "community_repost"
  | "community_mention"
  | "community_join_request"
  | "community_join_approved"
  | "community_report"
  | "beryva_wallet_linked"
  | "beryva_wallet_unlinked"
  | "beryva_security"
  | "beryva_payment"
  // Phase A-1
  | "beryl_notice";

export interface AppNotification {
  notificationId: string;
  type: AppNotificationType;
  read: boolean;
  createdAt: string;
  actor: { userId: string; name: string; username: string; avatarUrl: string | null } | null;
  group: { groupId: string; name: string } | null;
  chatId: string | null;
  emoji: string | null;
  /** Phase 12b/12c — missed_call / missed_group_call only. */
  callType?: "voice" | "video" | null;
  /** Phase C-2 — community_* only. */
  community?: { communityId: string; slug: string; name: string } | null;
  /** Phase I-3: beryva_wallet_* only: the wallet's short address. */
  detail?: string | null;
  href: string | null;
}

export interface NotificationPage {
  items: AppNotification[];
  nextCursor: string | null;
  unreadCount: number;
}

// Phase 12 — invite links and join requests (mirrors server/services/group-invite.service.ts).

export type InviteExpiry = "1d" | "7d" | "never";

export interface GroupInviteStatus {
  state: "none" | "active" | "expired" | "used_up";
  expiresAt: string | null;
  maxUses: number | null;
  useCount: number;
  createdAt: string | null;
  canCreate: boolean;
  canManage: boolean;
}

export interface GroupInvitePreview {
  groupId: string;
  name: string;
  avatarUrl: string | null;
  memberCount: number;
  approvalRequired: boolean;
  viewerStatus: "member" | "pending" | "none";
}

export interface GroupJoinRequest {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  via: "link" | "member_add";
  invitedBy: { userId: string; name: string } | null;
  createdAt: string;
}

// Phase 12b — calls (mirrors server/services/call.service.ts).

export type CallStatus = "ringing" | "accepted" | "ended" | "declined" | "cancelled" | "missed" | "busy";
export type CallType = "voice" | "video";

export interface CallPeer {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface CallView {
  callId: string;
  type: CallType;
  status: CallStatus;
  direction: "outgoing" | "incoming";
  peer: CallPeer;
  startedAt: string;
  ringingExpiresAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  /** Phase 12c — set for group calls (peer is then who started it). */
  group?: { groupId: string; name: string; avatarUrl: string | null } | null;
  /** Phase 12c — group calls: how many people joined. */
  participantCount?: number | null;
}

/** Phase 12c — a group's ongoing call (group-call:state, the banner, join/start responses). */
export interface GroupCallParticipant extends CallPeer {
  muted: boolean;
  cameraOff: boolean;
  joinedAt: string;
}

export interface GroupCallSummary {
  callId: string;
  groupId: string;
  groupName: string;
  groupAvatarUrl: string | null;
  type: CallType;
  startedBy: CallPeer;
  startedAt: string;
  participants: GroupCallParticipant[];
  maxParticipants: number;
}

export interface CallHistoryPage {
  items: CallView[];
  nextCursor: string | null;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export type CallSignal =
  | { type: "offer"; sdp: string }
  | { type: "answer"; sdp: string }
  | { type: "candidates"; candidates: IceCandidatePayload[] };

export interface IceServersResponse {
  iceServers: { urls: string[]; username?: string; credential?: string }[];
  expiresAt: number | null;
}

// Phase 13a — status (mirrors server/services/status.service.ts).

export type StatusKind = "text" | "image" | "video";
export type StatusAudience = "friends" | "followers" | "custom";

/** The quote above a private message that replies to a status. */
export interface StatusReplyQuote {
  statusId: string;
  kind: StatusKind;
  snippet: string | null;
  /** false once the status expired or was deleted → "Status no longer available". */
  available: boolean;
}

export interface StatusItem {
  statusId: string;
  type: StatusKind;
  text: string | null;
  backgroundColor: string | null;
  media: { url: string; width: number | null; height: number | null; durationSeconds: number | null } | null;
  createdAt: string;
  expiresAt: string;
  /** Phase C-3: the song and how it plays, or null for the original sound. Optional so older payloads still fit. */
  song?: PostSong | null;
  audience?: StatusAudience;
  viewCount?: number;
  viewed?: boolean;
}

export interface StatusAuthor {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface StatusGroup {
  author: StatusAuthor;
  statuses: StatusItem[];
  latestAt: string;
  allViewed: boolean;
  canReply: boolean;
}

export interface StatusFeed {
  mine: StatusItem[];
  recent: StatusGroup[];
  viewed: StatusGroup[];
}

export interface StatusViewer extends StatusAuthor {
  viewedAt: string;
}

// Phase 13b — channel videos (mirrors server/services/channel-video.service.ts).

export interface PostPhoto {
  url: string;
  width: number | null;
  height: number | null;
}

export interface VideoPost {
  videoId: string;
  /** Phase C-1: "video", or "photos" (1 to 10 photos, no sound). */
  kind: "video" | "photos";
  channel: { userId: string; username: string; displayName: string; avatarUrl: string | null };
  /** The video, or the first photo of a photo post. */
  url: string;
  /** Photo posts only; empty for videos. */
  photos: PostPhoto[];
  posterUrl: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  caption: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  shareCount: number;
  likedByMe: boolean;
  isMine: boolean;
  followingChannel: boolean;
  /** Phase C-3: the song and how it plays, or null for "Original sound". */
  song?: PostSong | null;
  /** Phase W-2: "Stored on IPFS". */
  ipfs?: PostIpfsInfo | null;
  /** Phase W-2: a paid post (while locked, url, photos and posterUrl are the blurred preview). */
  paid?: PaidPostInfo | null;
}

/** Phase W-2: a post's copy on IPFS (server/services/ipfs/ipfs.service.ts ipfsView). */
export interface PostIpfsInfo {
  status: "pending" | "pinned" | "failed" | "unpinned" | "private";
  metadataCid: string | null;
  metadataUrl: string | null;
  files: { cid: string; url: string; mime: string }[];
}

/** Phase W-2: a paid post as one viewer sees it (server/beryva/creator/post-views.ts). */
export interface PaidPostInfo {
  paidPostId: string;
  chain: "solana" | "sepolia";
  chainLabel: string;
  asset: "SOL" | "ETH" | "USDC";
  price: string;
  priceText: string;
  open: boolean;
  status: "registering" | "active" | "failed";
  isCreator: boolean;
  unlocked: boolean;
  previewUrl: string | null;
  mediaUrls: string[];
  kinds: ("photo" | "video")[];
  encryptedCids: { cid: string; url: string }[];
}

export interface VideoPage {
  items: VideoPost[];
  nextCursor: string | null;
}

export interface VideoCommentItem {
  commentId: string;
  author: { userId: string; name: string; username: string; avatarUrl: string | null };
  text: string;
  createdAt: string;
  canDelete: boolean;
}

export interface VideoCommentPage {
  items: VideoCommentItem[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------
// Phase 14 — Settings (server/services/session.service.ts, block.service.ts)
// ---------------------------------------------------------------------------

export interface SessionInfo {
  sessionId: string;
  label: string;
  browser: string;
  os: string;
  deviceType: "mobile" | "tablet" | "desktop";
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
}

export interface BlockedUser {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  blockedAt: string;
}

// ---------------------------------------------------------------------------
// Phase C-2 — Communities (mirrors server/services/community.service.ts and community-post.service.ts)
// ---------------------------------------------------------------------------

export interface CommunityItem {
  communityId: string;
  slug: string;
  name: string;
  description: string | null;
  topic: string;
  topicLabel: string;
  bannerUrl: string | null;
  avatarUrl: string | null;
  rules: { title: string; details: string | null }[];
  joinType: "open" | "request";
  memberCount: number;
  postCount: number;
  createdAt: string;
  viewer: {
    role: "owner" | "moderator" | "member" | null;
    status: "active" | "pending" | null;
    muted: boolean;
    canRead: boolean;
    canPost: boolean;
    canModerate: boolean;
    isOwner: boolean;
  };
}

export interface CommunityListPage {
  items: CommunityItem[];
  nextCursor: string | null;
}

export interface CommunityPostItem {
  postId: string;
  entryId: string;
  community: { communityId: string; slug: string; name: string; avatarUrl: string | null };
  author: { userId: string; name: string; username: string; avatarUrl: string | null };
  text: string | null;
  media: { kind: "photos" | "video"; items: { url: string; width: number | null; height: number | null }[] } | null;
  mentions: { userId: string; username: string }[];
  createdAt: string;
  replyCount: number;
  likeCount: number;
  repostCount: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  bookmarkedByMe: boolean;
  isMine: boolean;
  canModerate: boolean;
  canInteract: boolean;
  isPinned: boolean;
  parentId: string | null;
  replyingTo: { username: string } | null;
  deleted: "author" | "moderator" | null;
  repostedBy: { name: string; username: string } | null;
  depth: number;
  /** Phase W-2. */
  ipfs?: PostIpfsInfo | null;
  paid?: PaidPostInfo | null;
}

export interface CommunityPostPage {
  items: CommunityPostItem[];
  nextCursor: string | null;
}

export interface CommunityThread {
  ancestors: CommunityPostItem[];
  post: CommunityPostItem;
  replies: CommunityPostItem[];
}

export interface CommunityMemberItem {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  role: "owner" | "moderator" | "member";
  status: "active" | "pending" | "banned";
  since: string;
}

export interface CommunityReportItem {
  post: CommunityPostItem;
  reports: number;
  reasons: { reason: string; count: number }[];
  details: string[];
  lastReportedAt: string;
  /** Phase A-1: sent to Beryl's moderators. */
  escalated: boolean;
}

// ---------------------------------------------------------------------------
// Phase C-3: songs (mirrors server/services/song.service.ts)
// ---------------------------------------------------------------------------

export interface SongItem {
  songId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  audioUrl: string;
  durationSeconds: number;
  useCount: number;
}

/** A song on a post or status: the song, the part that plays, and the volumes (0 to 1). */
export interface PostSong extends SongItem {
  startSeconds: number;
  clipSeconds: number;
  songVolume: number;
  originalVolume: number;
}

export interface SongPage {
  items: SongItem[];
  nextCursor: string | null;
}
