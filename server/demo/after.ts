import { after } from "next/server";

/**
 * Phase DEMO: runs work after the response (Next's after()), so "Try the
 * demo" never waits for a network. Outside a request (tests, scripts) it
 * runs right away in the background. Failures are logged, never thrown.
 */
export function afterResponse(label: string, fn: () => Promise<unknown>): void {
  const safe = () => fn().catch((err) => console.error(`[demo] ${label} failed`, err instanceof Error ? err.message : err));
  try {
    after(safe);
  } catch {
    void safe();
  }
}
