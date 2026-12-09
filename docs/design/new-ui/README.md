# New UI: Beryl and BitKorra

These are the agreed screen designs for the new look. Each `.html` file is one phone screen, 390 × 844 (the BitKorra wallet home is 390 × 1800 because it scrolls). The markup uses inline styles, so every colour, size, gap and radius in a file is the exact value to build.

The files are design references, not app code. They use a small template syntax:
- `{{ name }}` is a value filled in by the script at the bottom of the file.
- `<sc-for>` repeats an item.
- `<sc-if>` shows a block only when a value is true.

The scripts only drive the demo (selected chips, toggles). Read them to see which states a screen has.

## Look

Calm and flat: navy background, teal for actions and active states, no glow and no gradient washes. Both apps share it.

| Token | Value | Use |
|---|---|---|
| bg | `#001020` | page background |
| bg-deep | `#040C14` | deepest areas, inputs on cards |
| card | `#0E2128` | cards, inputs, chips (off), tab bar |
| card-line | `rgba(140,220,230,.12)` | 1px card borders |
| row-line | `rgba(140,220,230,.10)` | dividers between rows |
| accent | `#00F0D0` | primary buttons, active tab, links, badges, "in" amounts |
| accent-ink | `#00222a` | text and icons on accent or light buttons |
| accent-soft | `rgba(0,240,208,.12)` | icon circles, selected tab background |
| light | `#CCEDF2` | secondary buttons, selected filter chips |
| text | `#FFFFFF` | main text |
| text-2 | `#B5C7CE` | body copy on dark |
| muted | `#8FA6B0` | labels, times, secondary lines |
| danger | `#FF8A98` | negative change, missed calls, sign out |
| warning | `#ffbd5c` | sandbox and caution notes |

Type: Inter. Page titles 24 to 26px / 800. Section titles 17px / 700. Small caps section labels 12px / 600 / letter-spacing 1.4px / muted. Body 14 to 15px. Labels 12 to 13px.

Shapes:
- Cards: radius 20 to 22.
- Buttons: height 52, fully rounded, 15 to 16px / 700.
- Icon buttons: 44 × 44 circles.
- Chips: height 36 to 40, fully rounded.
- Touch targets: at least 44px.

Icons: thin stroke icons (2 to 2.2 stroke), one set, no emoji.

Bottom tab bar (phones): floating, 68px tall, 14px from the sides and 16px from the bottom, card colour, radius 26. The active tab gets an accent-soft pill with an accent icon.
- Beryl tabs, in this order: **Status, Chats, Explore, Calls, Wallet**
- BitKorra tabs: **Wallet, Swap, P2P, Names, Activity**

## Beryl screens (`beryl/`)

| File | Screen |
|---|---|
| SignIn | Sign in: email code, Try the demo, terms line |
| Status | My status (add photo, text or song), recent with teal rings, viewed |
| Main | Chats: search, All / Unread / Groups filters, list with unread badges and status rings |
| Chat | Chat thread: bubbles, crypto payment bubble, voice note. The + button turns into × and opens Media, File, Crypto and Song. Mic button. |
| Explore | Full-screen feed (Community / Explore / Following): like, comments, tip, share, "Unlock for 0.001 SOL" |
| Community | X-style community: header, Top / Latest / Media / About, posts with roles, pinned post, new-post button |
| Calls | Voice and video shortcuts, recent calls with missed in red |
| InCall | Video call: encrypted label, your camera tile, mute, camera, flip, end |
| Wallet | "Powered by BitKorra": no balances, Open BitKorra, what you can do from Beryl |
| Notifications | New and earlier: tips, likes, replies, unlocks, missed calls |
| NewPost | Caption, media, song preview, paid post switch with price |
| Profile | Avatar, name.beryl, stats, Posts / Paid / Liked grid |
| Settings | Account, privacy, app settings, sign out |

## BitKorra screens (`bitkorra/`)

| File | Screen |
|---|---|
| Landing | Pitch, three features, Try the demo, Sign in with a wallet |
| SignIn | Ethereum wallet, Solana wallet, email code, Try the demo |
| Setup | Create wallet: step 2 of 3, recovery phrase hidden until tapped, warning |
| Unlock | PIN pad (6 dots), passkey option |
| Main | Wallet home: test notice, NGN / USD switch, total and 24h change, rate line, 8 shortcuts, naira card, coins, latest activity, linked wallets (0 of 5), test coin faucets, phrase warning |
| Coin | Coin detail: balance, price chart with ranges, Send / Receive / Swap, history |
| Tx | Transaction detail: amount, status, to, network, fee, date, explorer link |
| Send | Coin chips, To (address or name.korra with "Found"), amount with Max, network and fee, Review |
| Receive | Coin chips, QR, address, name, copy and share, network warning |
| Swap | You pay / you get cards, flip button, rate, price impact, network, Review |
| Names | Search a name, availability with Claim, your names |
| Activity | All / Received / Sent / Tips filters, transaction list |
| Notifications | Payments, tips, P2P, names, sign-ins, swaps |
| P2P | Buy / Sell, coin chips, offers with seller stats, price and limits |
| P2POrder | Order with escrow note, step tracker, seller bank details, I've paid, cancel, dispute |
| Creator | Earnings, tips / unlocks / paid posts counts, your paid posts, recent support |
| Naira | Sandbox naira balance, add and withdraw, account details, buy and sell crypto |
| Security | PIN, passkeys, auto-lock, recovery phrase, devices |
| Settings | Profile, sign-in, security, currency, notifications, appearance, terms, contracts, sign out |

## Notes for building

- Keep every feature and every route the apps have today. These designs change the look, not what the apps do. A feature or page missing from these files keeps working and gets the same tokens and components.
- The amounts, names and people in the files are demo data. Use real data in the app.
- The grey boxes labelled Video, Photo or Post are image areas.
- Dark is the only theme designed so far.
