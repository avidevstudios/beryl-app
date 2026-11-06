"use client";

import { useEffect } from "react";

/**
 * Phase DEMO: a demo account opened a key page (/wallet/keys/…). It has no
 * lock and no keys in the browser, so: a send's confirm step goes to the
 * demo confirm page, anything else (setting up a PIN, the recovery phrase)
 * back to the wallet. The key page itself never loads.
 */
export function demoKeyTarget(pathname: string): string {
  const send = /^\/wallet\/keys\/send\/([0-9a-f]{24})$/i.exec(pathname);
  return send ? `/wallet/demo/confirm/${send[1]}` : "/wallet";
}

export function DemoKeyRedirect() {
  useEffect(() => {
    window.location.replace(demoKeyTarget(window.location.pathname));
  }, []);
  return (
    <main className="mx-auto max-w-lg px-gutter py-10 text-sm text-text">
      Demo accounts don&apos;t use a PIN or recovery phrase. Taking you back…{" "}
      <a href="/wallet" className="font-medium text-accent-text hover:underline">
        Open the wallet
      </a>
    </main>
  );
}
