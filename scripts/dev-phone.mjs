// `npm run dev:phone`: the dev server plus a temporary HTTPS link for testing on a phone.
//
// Opens a Cloudflare quick tunnel (no account; a new random *.trycloudflare.com
// address every run) to http://localhost:3000, then starts `next dev` with that
// one host allowed (next.config.js, development only). The link works only while
// this command runs. Anyone with the link reaches your dev server: don't share it.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { bin, install, Tunnel } from "cloudflared";

const PORT = 3000;
const LOCAL = `http://localhost:${PORT}`;
const require = createRequire(import.meta.url);

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

if (await portInUse(PORT)) {
  console.error(`Port ${PORT} is already in use. Stop \`npm run dev\` (or whatever is using it) and run this again.`);
  process.exit(1);
}

// npm may skip the package's install script; fetch Cloudflare's binary on first use.
if (!existsSync(bin)) {
  console.log("Downloading cloudflared (first run only)...");
  await install(bin);
}

console.log("Opening a temporary HTTPS link...");
const tunnel = Tunnel.quick(LOCAL);
let next = null;
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  tunnel.stop();
  if (next && next.exitCode === null) next.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

const timeout = setTimeout(() => {
  console.error("Couldn't open a tunnel within 60 seconds. Check your internet connection and try again.");
  stop(1);
}, 60_000);

tunnel.on("error", (err) => {
  console.error("Tunnel error:", err.message);
  stop(1);
});
tunnel.on("exit", (code) => {
  if (!stopping) {
    console.error(`The tunnel closed (code ${code}). The phone link no longer works.`);
    stop(1);
  }
});

tunnel.once("url", (url) => {
  clearTimeout(timeout);
  const host = new URL(url).host;
  next = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "-p", String(PORT)], {
    stdio: "inherit",
    // Phase I-4: passkeys for the Beryva lock belong to the tunnel's own address
    // (a new one each run, so passkeys and device PINs made here only work for that run).
    env: { ...process.env, BERYL_DEV_TUNNEL_HOST: host, NEXT_PUBLIC_APP_URL: url, BERYVA_ORIGIN: url, BERYVA_RP_ID: host },
  });
  next.on("exit", (code) => stop(code ?? 0));

  const line = "=".repeat(Math.max(48, url.length + 4));
  console.log(`\n${line}\n  Open on your phone:\n\n  ${url}\n\n  New link every run. Works only while this runs.\n  Don't share it: it opens your dev server.\n${line}\n`);
});
