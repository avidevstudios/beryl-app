/**
 * Phase DOCS: the Privacy Policy, Terms of Service and Risk notice, shared
 * by Beryl and BitKorra (one company, one database, one account for both).
 * DRAFTS, pending legal review: the owner has them checked by a lawyer
 * before relying on them (LEGAL_AND_LAUNCH_CHECKLIST.md Part 1).
 *
 * Every statement here describes what the code does today. When the code
 * changes (for example account deletion arrives, or real money), these
 * change with it. Plain words, no em dashes, none of the banned words.
 */

export type LegalSlug = "privacy" | "terms" | "risk";

export type Block = string | { list: string[] };

export interface LegalSection {
  id: string;
  heading: string;
  body: Block[];
}

export interface LegalDocument {
  slug: LegalSlug;
  title: string;
  /** Shown under the title. */
  summary: string;
  sections: LegalSection[];
}

export const LEGAL_CONTACT = "bitkorra@gmail.com";
export const LEGAL_UPDATED = "14 December 2026";
export const LEGAL_DRAFT_NOTICE = "Draft, pending legal review. This document hasn't been checked by a lawyer yet and may change before launch.";
/** Who runs the apps: the registered company, its registration number (RC) with the Corporate Affairs Commission, and its registered address. */
export const LEGAL_OPERATOR = "Avidevstudios Limited";
export const LEGAL_RC_NUMBER = "RC 10069440";
export const LEGAL_REGISTERED_ADDRESS = "5 Ogadie Street, Benin City, Edo State, Nigeria";
/** The operator in full, for the "who we are" parts of the documents. */
export const LEGAL_OPERATOR_DETAILS = `${LEGAL_OPERATOR}, a private company registered in Nigeria (${LEGAL_RC_NUMBER}), with its registered address at ${LEGAL_REGISTERED_ADDRESS}`;
/** The copyright line for footers. */
export const LEGAL_COPYRIGHT = `© 2026 ${LEGAL_OPERATOR}. ${LEGAL_RC_NUMBER}.`;

export const LEGAL_PATHS: Record<LegalSlug, string> = { privacy: "/privacy", terms: "/terms", risk: "/risk" };
export const LEGAL_LINK_TEXT: Record<LegalSlug, string> = { privacy: "Privacy Policy", terms: "Terms of Service", risk: "Risk notice" };

const PRIVACY: LegalDocument = {
  slug: "privacy",
  title: "Privacy Policy",
  summary:
    "What Beryl and BitKorra collect, why, who handles it for us, how long we keep it and what you can ask us to do with it. Written with the Nigeria Data Protection Act 2023 in mind.",
  sections: [
    {
      id: "who",
      heading: "Who we are",
      body: [
        `Beryl (a social app: chats, calls, status, channels and communities) and BitKorra (a self-custody money app on test networks) are run by ${LEGAL_OPERATOR_DETAILS}. ${LEGAL_OPERATOR} is the data controller for both. They share one account system and one database: the same email or wallet signs in to both.`,
        `Questions, requests and complaints: ${LEGAL_CONTACT}.`,
      ],
    },
    {
      id: "what",
      heading: "What we collect",
      body: [
        {
          list: [
            "Account: your email address (if you sign in with one), your name, username, profile photo and bio. Wallet-only accounts have no email.",
            "Sign-in wallets and wallet addresses: the public addresses of wallets you sign in with or link, and the public addresses of your BitKorra wallet. We never receive your recovery phrase or private keys.",
            "What you post and send: messages, photos, videos, voice notes and files in chats and groups, statuses, channel posts, community posts and comments, likes and follows. Messages are not end-to-end encrypted: they are stored on our servers in a way we can read.",
            "Phone number, only if you choose to verify one in Beryl.",
            "Devices and sessions: the browser, operating system and IP address of each signed-in device, and when it was last active, so you can see and sign out your devices.",
            "Money activity on BitKorra: sends, swaps, tips, paid posts, P2P orders and their chat and proof of payment, naira activity (in a payment partner's sandbox today), and an audit log of security events with the device and IP address.",
            "Identity checks (simulated today): for naira and P2P we keep only the last four digits of your BVN or NIN and the provider's reference, not the full number or the document.",
            "Error logs: when something breaks, a report with the error and the page, sent to our error tracker. We remove cookies, headers, request bodies, query strings and your user details first, and send nothing at all from wallet key pages.",
          ],
        },
        "We don't use advertising or analytics trackers, and we don't sell your data.",
      ],
    },
    {
      id: "public",
      heading: "What is public by design",
      body: [
        "Anything recorded on a blockchain is public and permanent: your wallet addresses, transactions, .korra or .beryl names and their records, tips, paid-post purchases and P2P escrow steps. Nobody, including us, can change or delete it.",
        "Channel and community posts are also copied to IPFS (a public file network) through our pinning provider. Deleting a post removes our copy, but other copies on IPFS may remain. Paid posts are stored on IPFS encrypted, and only buyers and the creator can open them through our server.",
      ],
    },
    {
      id: "why",
      heading: "Why we use it (our legal basis)",
      body: [
        {
          list: [
            "To run the service you signed up for (contract): your account, sign-in, chats, posts, wallet screens, sends and orders.",
            "To keep accounts and money safe (legitimate interest and legal obligation): rate limits, device lists, security alerts, audit logs, fraud and abuse checks, resolving P2P disputes and acting on reports.",
            "With your consent: optional phone verification, browser notifications and anything else we ask you to turn on. You can withdraw consent at any time.",
            "To meet legal duties, for example identity checks once real naira is offered through licensed partners.",
          ],
        },
      ],
    },
    {
      id: "processors",
      heading: "Who handles data for us",
      body: [
        "These companies process data on our behalf, under their own terms and security measures. Several are outside Nigeria (mostly in the United States or the European Union), so your data is transferred abroad. We rely on their contractual safeguards for that and will add the Nigeria Data Protection Commission's approved terms where needed.",
        {
          list: [
            "MongoDB Atlas: the database where accounts, messages, posts and records are stored.",
            "Vercel: hosting for both apps and their scheduled job.",
            "Supabase: live updates (new messages, notifications); messages pass through but aren't stored there.",
            "Cloudinary: photos, videos, voice notes and files you upload.",
            "Pinata: pinning posts to IPFS.",
            "Resend: sending sign-in codes and security emails.",
            "Sentry: error reports, cleaned as described above.",
            "Alchemy: reading Ethereum Sepolia and wallet history (your public addresses are sent to it).",
          ],
        },
        "Also used, with less data: Solana devnet and Bitcoin signet network providers (public addresses), CoinGecko (prices only, nothing about you), Monnify in its sandbox (naira test accounts) and, if you connect a phone wallet, WalletConnect.",
      ],
    },
    {
      id: "retention",
      heading: "How long we keep it",
      body: [
        {
          list: [
            "Your account and what you post: until you delete it or ask us to delete your account.",
            "Statuses: 24 hours, then they're hidden and removed from the database. Photos and videos of expired statuses can stay on our media storage for now; we're adding their cleanup.",
            "Sign-in codes: a few minutes. Sessions: they stop working after 30 days or when you sign out; their records are kept with your account for now.",
            "Demo accounts: deleted with everything in them 24 hours after they were made.",
            "Security and money audit logs, and the admin audit log: kept while we may need them to investigate a problem or a dispute, and for as long as the law requires once real money is involved.",
            "Error reports: 30 days, the retention of our error tracker's plan.",
            "On-chain records and other copies on IPFS: permanent, outside our control.",
          ],
        },
      ],
    },
    {
      id: "rights",
      heading: "Your rights",
      body: [
        "Under the Nigeria Data Protection Act 2023 (and similar laws elsewhere) you can ask us to:",
        {
          list: [
            "tell you what we hold about you and give you a copy;",
            "correct anything that's wrong (you can change your name, bio and photo in Settings yourself);",
            "delete your data or your whole account;",
            "stop or limit some uses, or object to them;",
            "give you your data in a format you can take elsewhere;",
            "withdraw a consent you gave.",
          ],
        },
        `Email ${LEGAL_CONTACT} from the email on your account (or tell us which wallet signs in to it and sign a message we send you). We answer within 30 days. Deleting an account inside the app isn't built yet, so for now we do it by request.`,
        "If you're unhappy with our answer, you can complain to the Nigeria Data Protection Commission (ndpc.gov.ng) or the data protection authority where you live.",
      ],
    },
    {
      id: "security",
      heading: "How we protect it",
      body: [
        "HTTPS everywhere, sessions that can be signed out per device, strict security headers, rate limits, and server-side checks on every action. Your BitKorra wallet's keys are made and used in your browser and locked with your PIN or passkey; our server can't open them.",
        "If a breach puts your data at risk, we'll tell the Nigeria Data Protection Commission within 72 hours of finding out, and tell you without undue delay.",
      ],
    },
    {
      id: "cookies",
      heading: "Cookies and storage",
      body: [
        "We only use what the apps need to work: a sign-in cookie, short-lived cookies during sign-up and the admin step-up, your theme choice in your browser, and (on BitKorra) your device's wallet slot and key in your browser's storage. No advertising or tracking cookies, so there's no cookie banner.",
      ],
    },
    {
      id: "age",
      heading: "Age",
      body: ["Beryl and BitKorra are for people 18 and over. If you think a child has made an account, email us and we'll remove it."],
    },
    {
      id: "changes",
      heading: "Changes",
      body: ["We'll update this page when what we collect or who handles it changes, and tell you in the app before a change that affects you takes effect."],
    },
  ],
};

const TERMS: LegalDocument = {
  slug: "terms",
  title: "Terms of Service",
  summary: "The rules for using Beryl and BitKorra. By making an account, or opening a demo account, you agree to them.",
  sections: [
    {
      id: "about",
      heading: "About these terms",
      body: [
        `These terms are between you and ${LEGAL_OPERATOR_DETAILS}, which runs Beryl and BitKorra. One account works in both apps. If you don't agree, don't use them.`,
      ],
    },
    {
      id: "test",
      heading: "Test networks only, for now",
      body: [
        "BitKorra runs on Ethereum Sepolia, Solana devnet and Bitcoin signet, and naira runs in a payment partner's sandbox. Coins there have no value and can't be exchanged for real money. Identity checks and the coin desk are simulated.",
        "Don't send real coins to a BitKorra address, and don't pay real money for test coins. Before anything here touches real money we'll publish new terms, and you'll have to accept them.",
      ],
    },
    {
      id: "account",
      heading: "Your account",
      body: [
        {
          list: [
            "You must be 18 or over.",
            "Keep your email, sign-in wallet and devices safe. You're responsible for what happens on your account.",
            "One person per account. Don't pretend to be someone else.",
            "Demo accounts are for trying the apps: they're deleted after 24 hours, can only move tiny amounts of test coins, and can't be kept.",
          ],
        },
      ],
    },
    {
      id: "wallet",
      heading: "Your wallet is yours alone",
      body: [
        "Your BitKorra wallet is non-custodial. Its 12-word recovery phrase and keys are made in your browser and locked with your PIN or passkey. We never see them, never store them and can't use them.",
        {
          list: [
            "You own your recovery phrase, and you alone are responsible for keeping it safe and secret.",
            "If you lose the phrase and every device and passkey that can open the wallet, the wallet and everything in it are gone. Nobody can recover it, including us.",
            "We will never ask for your phrase, PIN or private key. Anyone who does is trying to steal from you.",
            "Wallets you link from elsewhere (MetaMask, Phantom and others) stay under your control; we only see their public addresses.",
          ],
        },
      ],
    },
    {
      id: "irreversible",
      heading: "Transactions can't be reversed",
      body: [
        "A transaction on a blockchain is final once the network confirms it. We can't cancel it, reverse it or get coins back from a wrong address. Check the recipient, the network and the amount on the review screen before you confirm. Network fees go to the network, not to us, and aren't refunded.",
      ],
    },
    {
      id: "p2p",
      heading: "P2P trading and disputes",
      body: [
        "In the P2P market you trade with other people, not with us. We provide the market, the escrow contracts and dispute handling.",
        {
          list: [
            "Only accounts that passed the required identity tier can post ads, and per-order, daily and new-account limits apply. You can have at most 3 open orders.",
            "The seller locks the coins in the escrow contract before the buyer pays. The buyer pays within the ad's payment window (15, 30 or 60 minutes) and then marks the order paid.",
            "Sellers: release only after you've seen the money in your own bank account or naira balance. A screenshot is not a payment.",
            "If the buyer never marks paid before the deadline, the seller can take the coins back. The buyer can cancel before paying.",
            "After an order is marked paid, either side can open a dispute. Our team looks at the order, its chat, the proof of payment and the escrow on chain, and decides for the buyer or the seller; a dedicated arbiter key signs that decision on chain. Large disputes need a second reviewer. Our decision on the escrow is final, but it doesn't stop you taking your claim against the other person elsewhere.",
            "Ads pause themselves after a poor completion record or lost disputes. Abuse of the market can end your access to it.",
          ],
        },
      ],
    },
    {
      id: "banned",
      heading: "What you can't do",
      body: [
        {
          list: [
            "Break the law, including money laundering, terrorist financing, fraud, scams or sanctions evasion.",
            "Sell, buy or promote anything illegal, or post content that is illegal, sexual content involving minors, threats, harassment, hate or content that infringes someone's rights.",
            "Impersonate a person, a business or us, or phish for recovery phrases, PINs or codes.",
            "Pay real money for test coins, or present test coins as having value.",
            "Attack, overload, scrape or reverse engineer the apps, get around our limits, or use bots to make accounts.",
            "Use someone else's account, bank account or identity.",
          ],
        },
        "We can remove content, limit features, freeze money leaving an account, suspend or ban accounts that break these rules, and report illegal activity to the authorities. Our admins act through a logged console, with a written reason for every action.",
      ],
    },
    {
      id: "content",
      heading: "Your content",
      body: [
        "You keep ownership of what you post. You give us permission to store, show and copy it as needed to run the apps, including pinning public posts to IPFS. Report anything that breaks these terms or your rights with the Report button or by email; we act on valid takedown requests.",
      ],
    },
    {
      id: "service",
      heading: "The service",
      body: [
        "The apps are offered as they are, while they're in testing. Features change, can pause (we have switches to pause money features in an emergency) and may have bugs. Smart contracts and programs we wrote have tests but haven't been audited. We don't promise the apps will always be available or free of errors.",
      ],
    },
    {
      id: "liability",
      heading: "Limits of our liability",
      body: [
        "To the extent the law allows, we aren't liable for: losses from a lost or stolen recovery phrase, PIN, device or passkey; transactions you confirmed, including to a wrong address; actions of other users, including P2P counterparties; network failures, fees or forks; bugs in smart contracts or outside wallets; or indirect losses such as lost profits.",
        "Where we are liable, our total liability is limited to the fees you paid us in the 12 months before the claim. Today the apps are free, so that is nothing. Nothing here limits liability that Nigerian law doesn't allow us to limit, such as for fraud.",
      ],
    },
    {
      id: "ending",
      heading: "Ending",
      body: [
        "You can stop using the apps at any time and ask us to delete your account. We can end or suspend your access if you break these terms. Your wallet keeps working outside our apps: import your recovery phrase into any standard wallet.",
      ],
    },
    {
      id: "law",
      heading: "Law and disputes with us",
      body: [
        `These terms are governed by the laws of the Federal Republic of Nigeria. If we have a disagreement, email ${LEGAL_CONTACT} first and we'll try to settle it within 30 days. If we can't, the courts of Nigeria decide.`,
      ],
    },
    {
      id: "changes",
      heading: "Changes",
      body: ["We'll tell you in the app before changes take effect. Using the apps after that means you accept the new terms."],
    },
  ],
};

const RISK: LegalDocument = {
  slug: "risk",
  title: "Risk notice",
  summary: "Crypto carries real risks, even when, as on BitKorra today, the coins are only test coins. Read this before you use the wallet, swap, tips or P2P.",
  sections: [
    {
      id: "advice",
      heading: "Not financial advice",
      body: [
        "Nothing in Beryl or BitKorra is financial, investment, tax or legal advice. Prices, values and charts are for information only. Test coins are shown at the real coin's price for display, but have no value. Decide for yourself, and get professional advice where you need it.",
      ],
    },
    {
      id: "crypto",
      heading: "Crypto risks",
      body: [
        {
          list: [
            "Prices can rise or fall sharply, and you can lose some or all of what you put in.",
            "Transactions are final. A wrong address, network or amount can't be undone.",
            "Networks can be slow, congested or down, and fees change without warning.",
            "Scams are common: fake support, fake apps and people asking for your recovery phrase.",
            "Laws and rules about crypto in Nigeria and elsewhere are changing and may limit what you can do.",
          ],
        },
      ],
    },
    {
      id: "contracts",
      heading: "Smart contract risk",
      body: [
        "BitKorra Swap, the P2P escrows, tips, paid posts and names run on smart contracts and programs we wrote. They're tested and their code is public, but they haven't had an independent audit. A bug could lock or lose coins. That is why they only run on test networks today, and why an audit comes before any real network.",
      ],
    },
    {
      id: "phrase",
      heading: "A lost phrase means lost funds",
      body: [
        "Your recovery phrase is the only full backup of your wallet. If you lose it and every device and passkey that can open the wallet, the coins are gone for good. If someone else gets it, they can take everything. Write it down, keep it offline and private, and never type it into a website or send it to anyone.",
      ],
    },
    {
      id: "p2p",
      heading: "Trading with people",
      body: [
        "In P2P trades the other person may not pay, may pay with stolen money, or may show a fake receipt. The escrow and our dispute process reduce these risks; they don't remove them. Release coins only after the money is in your own account.",
      ],
    },
    {
      id: "test",
      heading: "Test networks today",
      body: [
        "Everything on BitKorra runs on test networks and in sandboxes. Test coins have no value. Never send real coins to a BitKorra address, and never pay real money for test coins.",
      ],
    },
  ],
};

export const LEGAL_DOCUMENTS: Record<LegalSlug, LegalDocument> = { privacy: PRIVACY, terms: TERMS, risk: RISK };

/** Every word of a document, for the copy-rules test. */
export function documentText(doc: LegalDocument): string {
  const blocks = doc.sections.flatMap((s) => [s.heading, ...s.body.flatMap((b) => (typeof b === "string" ? [b] : b.list))]);
  return [doc.title, doc.summary, ...blocks].join("\n");
}
