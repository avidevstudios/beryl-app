import { beforeAll, afterAll, afterEach } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// jsdom test environment provides a global `window`; the node environment
// used for service-layer tests does not. Component tests (**/*.test.tsx,
// see vitest.config.ts environmentMatchGlobs) don't touch the database at
// all, so skip the in-memory MongoDB setup for them entirely — it's slower
// and adds a failure mode (mongod binary download) unrelated to what those
// tests actually check.
//
// The jest-dom/vitest import is loaded ONLY for dom-environment tests, via
// a dynamic import — not just conditionally executed, but never loaded at
// all for node-environment (service) tests. That's deliberate: the
// already-approved relationship/auth/profile test suites must not change
// behavior at all from this phase, so this avoids even importing a new
// module into their environment.
const isDomEnvironment = typeof window !== "undefined";

if (isDomEnvironment) {
  await import("@testing-library/jest-dom/vitest");
}

let mongod: MongoMemoryServer;

// Every worker runs its own mongod. If one dies or drops its connection
// mid-run, write down why — exit code/signal, connection events and the
// mongod's last log lines — to <tmpdir>/beryl-test-mongod/ and stderr.
const MONGOD_LOG_LINES = 200;
let stopping = false;
const mongodLog: string[] = [];
function rememberLogLine(line: string) {
  mongodLog.push(line);
  if (mongodLog.length > MONGOD_LOG_LINES) mongodLog.shift();
}
function reportMongodTrouble(what: string) {
  if (stopping) return;
  const dir = join(tmpdir(), "beryl-test-mongod");
  const file = join(dir, `${Date.now()}-worker-${process.pid}.log`);
  const body = [`${new Date().toISOString()} ${what}`, "--- last mongod output ---", ...mongodLog].join("\n");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, body);
  } catch {
    // reporting must never break the run
  }
  console.error(`[test mongod] ${what} (details: ${file})`);
}

// mongodb-memory-server probes a random port by listening on it and only
// retries on EADDRINUSE. On Windows, ports inside a reserved range (Hyper-V/
// WSL, see `netsh interface ipv4 show excludedportrange protocol=tcp`)
// fail with EACCES instead; and with parallel workers, another process can
// take the port between the probe and mongod binding it, so mongod exits at
// startup with code 48 (MongoDB's "network port unavailable"). Both are
// port-picking races, not database failures: try a fresh random port.
function isPortRace(err: unknown): boolean {
  if ((err as NodeJS.ErrnoException).code === "EACCES") return true;
  return err instanceof Error && /closed unexpectedly with code "48"/.test(err.message);
}

async function createMongod(attempts = 5): Promise<MongoMemoryServer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await MongoMemoryServer.create({
        instance: { storageEngine: "wiredTiger", args: ["--wiredTigerCacheSizeGB", "0.25"] },
      });
    } catch (err) {
      if (!isPortRace(err) || attempt >= attempts) throw err;
      console.error(`[test mongod] startup attempt ${attempt} lost a port race (${err instanceof Error ? err.message : String(err)}); retrying`);
    }
  }
}

if (!isDomEnvironment) {
  beforeAll(async () => {
    // WiredTiger, like Atlas: the default for this MongoDB version (6.0) is
    // ephemeralForTest, which doesn't isolate concurrent deletes the way
    // production does — concurrency tests should run on the real engine.
    // WiredTiger's default cache is ~half of RAM per mongod and every worker
    // has its own, so cap it.
    mongod = await createMongod();
    // The package doesn't export its event-name enum, so listen by name.
    const instance = mongod.instanceInfo?.instance;
    const events = instance as unknown as NodeJS.EventEmitter | undefined;
    events?.on("instanceSTDOUT", rememberLogLine);
    events?.on("instanceSTDERR", rememberLogLine);
    events?.on("instanceClosed", (code: number | null, signal: string | null) =>
      reportMongodTrouble(`mongod (pid ${instance?.mongodProcess?.pid}) exited: code ${code}, signal ${signal}`)
    );
    events?.on("instanceError", (err: unknown) => reportMongodTrouble(`mongod error: ${String(err)}`));
    process.env.MONGODB_URI = mongod.getUri();
    process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-32chars";
    await mongoose.connect(process.env.MONGODB_URI);
    mongoose.connection.on("disconnected", () => reportMongodTrouble("mongoose disconnected"));
    mongoose.connection.on("error", (err) => reportMongodTrouble(`mongoose connection error: ${String(err)}`));
  });

  afterEach(async () => {
    const collections = mongoose.connection.collections;
    for (const collection of Object.values(collections)) {
      await collection.deleteMany({});
    }
  });

  afterAll(async () => {
    stopping = true;
    await mongoose.disconnect();
    await mongod?.stop();
  });
}
