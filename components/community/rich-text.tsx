import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// http(s) links, and @usernames (Beryl's username rules: 3 to 24 of a-z, 0-9, dot, underscore).
const TOKEN =
  /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|(^|[^a-zA-Z0-9_.@])@([a-z0-9._]{3,24})/g;

/**
 * Phase C-2: post text with links and @mentions as links. Built from text
 * nodes and anchors only (never HTML), so nothing in a post can inject markup.
 * Only http and https links become links. A mention links to the person when
 * the server resolved them; otherwise it stays plain text.
 */
export function RichText({
  text,
  mentions,
  className,
}: {
  text: string;
  mentions: { userId: string; username: string }[];
  className?: string;
}) {
  const byUsername = new Map(mentions.map((m) => [m.username, m.userId]));
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (match[1]) {
      parts.push(text.slice(last, index));
      const url = match[1];
      parts.push(
        <a
          key={index}
          href={url}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className="text-accent-text [overflow-wrap:anywhere] hover:underline"
        >
          {url.replace(/^https?:\/\//, "")}
        </a>,
      );
      last = index + url.length;
    } else {
      const lead = match[2] ?? "";
      const username = (match[3] ?? "").replace(/\.+$/, "");
      const start = index + lead.length;
      parts.push(text.slice(last, start));
      const userId = byUsername.get(username);
      parts.push(
        userId ? (
          <Link
            key={start}
            href={`/u/${userId}`}
            className="text-accent-text hover:underline"
          >
            @{username}
          </Link>
        ) : (
          `@${username}`
        ),
      );
      last = start + 1 + username.length;
    }
  }
  parts.push(text.slice(last));
  return (
    <p className={cn("whitespace-pre-wrap break-words", className)}>{parts}</p>
  );
}
