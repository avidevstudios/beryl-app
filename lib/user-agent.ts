/**
 * Phase 14 — a small, dependency-free user-agent reader for the Devices
 * screen. Only coarse, display-level facts (browser, OS, phone/tablet/
 * desktop); never used for any security decision. Order matters: Edge,
 * Opera and Samsung Internet all also claim to be Chrome, and Chrome
 * claims to be Safari.
 */

export type DeviceType = "mobile" | "tablet" | "desktop";

export interface ParsedUserAgent {
  browser: string;
  os: string;
  deviceType: DeviceType;
  /** e.g. "Chrome on Windows" — what the Devices list shows. */
  label: string;
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOpera\b/, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b|\biPad\b|\biPod\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

export function parseUserAgent(userAgent: string | null | undefined): ParsedUserAgent {
  const ua = userAgent ?? "";
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? "Unknown browser";
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? "Unknown system";
  const deviceType: DeviceType = /\biPad\b|\bTablet\b|Android(?!.*Mobile)/.test(ua)
    ? "tablet"
    : /\bMobi|\biPhone\b|\biPod\b/.test(ua)
      ? "mobile"
      : "desktop";
  const knownBrowser = browser !== "Unknown browser";
  const knownOs = os !== "Unknown system";
  const label = knownBrowser ? `${browser} on ${os}` : knownOs ? `${os} device` : "Unknown device";
  return { browser, os, deviceType, label };
}
