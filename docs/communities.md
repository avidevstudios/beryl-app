# Communities (phase C-2)

The Community tab in Channels, built like X Communities on Beryl's own stack.

## Screens

| Route | What it is |
|---|---|
| `/channels/community` | Community home: **Feed** (posts from communities I've joined and haven't muted; Latest or Top), **Discover** (search by name, browse by topic, suggestions), **Bookmarks**. Someone in no community lands on Discover. |
| `/channels/community/new` | Create a community. |
| `/channels/c/<slug>` | A community: header (banner, avatar, name, members, Join / Joined / Requested), tabs Top, Latest, Media, About, Members. |
| `/channels/c/<slug>/post/<postId>` | A post on its own page: the posts above it, the post, and every reply below it as a thread. |
| `/channels/c/<slug>/manage` | Moderator tools: Requests, Reports, Members, Banned, and Settings (owner only). |

## Data (`models/Community.ts`)

- `Community`: name (unique, case-insensitive), slug (the link; never changes), description, topic, banner, avatar, rules (up to 10), join type (`open` or `request`), owner, `memberCount`, `postCount`, `pinnedPostId`.
- `CommunityMember`: one row per person per community, with `role` (owner, moderator, member) and `status` (active, pending = a join request, banned), `rulesAcceptedAt`, `mutedAt`.
- `CommunityPost`: posts, replies and reposts in one collection. A reply has `parentId` and `ancestors` (every post above it); a repost is `kind: "repost"` pointing at `repostOfId` (one per person per post). Deleting or removing a post clears its content and keeps the row, so its replies keep their place in the thread.
- `CommunityPostLike` and `CommunityBookmark`: one row per person per post.
- Reports reuse the `Report` collection (`targetType: "community_post"`, with `communityId`).

## Who can do what (`server/services/community-permission.service.ts`)

| | Open community | Request to join |
|---|---|---|
| Read posts and members | anyone signed in | active members |
| See the header and About | anyone signed in | anyone signed in |
| Post, reply, like, repost, report | active members | active members |
| Bookmark | anyone who can read | anyone who can read |
| Remove posts, pin, remove or ban members, join requests, reports | owner and moderators | owner and moderators |
| Edit, delete, add or remove moderators | owner | owner |

- Nobody acts on the owner or on themselves; only the owner acts on a moderator.
- The owner can't leave; they delete the community instead.
- Banned people can't see the community at all (it answers "not found"), can't join or ask, and their posts there are hidden from everyone.
- Blocks (either way) hide the other person's posts, reposts and replies everywhere: feeds, threads, bookmarks, post links and the member list. In a thread, a hidden reply with visible replies under it shows as "You can't see this post."

## Feeds

- **Latest**: posts and reposts, newest first, cursor-paginated. The pinned post comes first.
- **Top**: (1 + 2 × likes + replies + 2 × reposts) ÷ (age in hours + 2)^1.5, paged from one snapshot. The pinned post comes first.
- **Media**: posts with photos or a video, newest first.
- **Home**: Latest or Top across my active, unmuted communities.

## Posts

- Up to 1000 characters, and up to 4 photos or 1 video of up to 2 minutes (upload purpose `community_post_media`, folder `beryl/communities/<community>/posts/<uploader>`, verified on Cloudinary).
- Links (http and https only) and @mentions are shown as links; text is never rendered as HTML.
- No editing. The author deletes (with a confirm step); moderators remove.

## Notifications (one "Communities" switch in Settings → Notifications)

`community_reply`, `community_like`, `community_repost`, `community_mention` (only people who can read the community), `community_join_approved`; and for the owner and moderators `community_join_request` and `community_report` (never names the reporter). Undoing a like or repost removes its notification; deleting a post removes all of its notifications.

## Rate limits

Create a community 5 a day; join or ask 30 an hour; posts 20 an hour; replies 60 an hour; likes 120 a minute; reposts 30 a minute; bookmarks 120 a minute; reports 20 an hour; moderator actions 120 an hour.

## Phase W-2

- Every post is also stored on IPFS ("Stored on IPFS" with its CID); deleting or removing a post unpins it. Copies others pinned can't be removed.
- Tip on posts (not on your own), and "Make this a paid post" in the author's menu for posts with photos or a video. A paid post's media is a blurred preview until it's bought. How it works: `docs/beryva.md`, "Phase W-2".

## Known gaps

- No transfer of ownership; an owner who wants out deletes the community.
- Reports are reviewed by each community's own moderators. Phase A-1: a report they can't settle can be sent to Beryl ("Send to Beryl" in Reports); every open report also shows in the admin console's moderation queue (`docs/admin.md`).
- No editing posts (by design), no polls, no quote posts.
- Join requests don't expire.
- Members and search use simple offset paging, so a list can shift by one if it changes while you scroll.
