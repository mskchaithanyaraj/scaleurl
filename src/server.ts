import dotenv from "dotenv";
dotenv.config();

import app from "./app";
import prisma from "./config/db";
import redis from "./config/redis";

// ─── Server Entry Point ───────────────────────────────────
// This file is responsible for:
//   1. Verifying DB connectivity before accepting requests
//   2. Starting the HTTP server
//   3. Graceful shutdown on SIGTERM / SIGINT
//
// Separation of app.ts and server.ts means the app can be
// imported by tests without starting an HTTP server.

const PORT = parseInt(process.env.PORT ?? "3000", 10);

async function startServer(): Promise<void> {
  // ── Verify MySQL connection ────────────────────────────
  try {
    await prisma.$connect();
    console.log("[MySQL] Connected successfully.");
  } catch (err) {
    console.error("[MySQL] Failed to connect:", err);
    process.exit(1); // Fatal — cannot run without MySQL
  }

  // ── Start HTTP server ──────────────────────────────────
  const server = app.listen(PORT, () => {
    console.log(`
  ╔══════════════════════════════════════════╗
  ║           ScaleURL is running            ║
  ║  Server  → http://localhost:${PORT}          ║
  ║  Health  → http://localhost:${PORT}/health   ║
  ╚══════════════════════════════════════════╝
    `);
  });

  // ── Graceful Shutdown ──────────────────────────────────
  // When the process receives SIGTERM (e.g., Docker stop) or
  // SIGINT (Ctrl+C), we:
  //   1. Stop accepting new connections
  //   2. Close existing connections
  //   3. Disconnect from MySQL and Redis cleanly
  //
  // This prevents data corruption and connection leaks.
  async function shutdown(signal: string): Promise<void> {
    console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);

    server.close(async () => {
      console.log("[Server] HTTP server closed.");

      try {
        await prisma.$disconnect();
        console.log("[MySQL] Disconnected.");
      } catch (err) {
        console.error("[MySQL] Error during disconnect:", err);
      }

      try {
        redis.disconnect();
        console.log("[Redis] Disconnected.");
      } catch (err) {
        console.error("[Redis] Error during disconnect:", err);
      }

      console.log("[Server] Shutdown complete. Goodbye.");
      process.exit(0);
    });

    // Force exit after 10 seconds if graceful shutdown stalls
    setTimeout(() => {
      console.error("[Server] Forced shutdown after timeout.");
      process.exit(1);
    }, 10_000);
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer().catch((err) => {
  console.error("[Server] Startup failed:", err);
  process.exit(1);
});
