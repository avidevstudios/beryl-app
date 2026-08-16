import { beforeAll, afterAll, afterEach } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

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

if (!isDomEnvironment) {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-32chars";
    await mongoose.connect(process.env.MONGODB_URI);
  });

  afterEach(async () => {
    const collections = mongoose.connection.collections;
    for (const collection of Object.values(collections)) {
      await collection.deleteMany({});
    }
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });
}
