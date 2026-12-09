import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The D-1 tokens add names tailwind-merge can't guess (tailwind.config.ts):
// without these, `text-title` would be read as a colour and drop `text-text`.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["title", "title-lg", "section"] }],
      // Phase UI radii (tailwind.config.ts), so `rounded-card` and `rounded-full` replace each other.
      rounded: [{ rounded: ["card", "input", "glass", "chip", "bar", "bubble", "tail"] }],
      "border-w": [{ border: ["hairline"] }],
      "border-w-t": [{ "border-t": ["hairline"] }],
      "border-w-b": [{ "border-b": ["hairline"] }],
      "border-w-r": [{ "border-r": ["hairline"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
