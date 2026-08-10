import { PrismaClient } from "@prisma/client";

// ─── Prisma Client Singleton ─────────────────────────────
// We create a single PrismaClient instance and reuse it
// across the entire application. This prevents connection
// pool exhaustion (Prisma manages a connection pool internally).
//
// In development, we attach it to `global` to prevent
// hot-reload (ts-node-dev) from creating multiple instances.

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

const prisma: PrismaClient =
  global.__prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "warn", "error"]
        : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  global.__prisma = prisma;
}

export default prisma;
