import Redis from "ioredis";
import dotenv from "dotenv";

dotenv.config();

// ─── Redis Client Singleton ──────────────────────────────
// ioredis automatically handles reconnection with exponential
// backoff. We configure it to retry up to 10 times.
//
// IMPORTANT: If Redis is unavailable, the application should
// still work — it will simply fall through to MySQL.
// Redis failures are NON-FATAL by design (graceful degradation).

const redisConfig = {
  host: process.env.REDIS_HOST ?? "localhost",
  port: parseInt(process.env.REDIS_PORT ?? "6379", 10),
  password: process.env.REDIS_PASSWORD || undefined,
  // Retry strategy: wait 2^attempt * 50ms, max 30 seconds
  retryStrategy(times: number): number | null {
    const delay = Math.min(50 * Math.pow(2, times), 30_000);
    console.warn(`[Redis] Reconnecting in ${delay}ms (attempt ${times})...`);
    if (times > 10) {
      console.error("[Redis] Max reconnection attempts reached. Giving up.");
      return null; // stop retrying
    }
    return delay;
  },
  // Don't crash the process if Redis is down on startup
  enableOfflineQueue: false,
  lazyConnect: true,
};

const redis = new Redis(redisConfig);

// ─── Event Listeners ─────────────────────────────────────
redis.on("connect", () => {
  console.log("[Redis] Connected successfully.");
});

redis.on("error", (err: Error) => {
  // Log but don't crash — the service layer handles Redis errors gracefully
  console.error("[Redis] Error:", err.message);
});

redis.on("close", () => {
  console.warn("[Redis] Connection closed.");
});

// ─── Connect ─────────────────────────────────────────────
// We call connect() explicitly (because lazyConnect: true).
// This allows the app to start even if Redis is temporarily down.
redis.connect().catch((err: Error) => {
  console.error("[Redis] Initial connection failed:", err.message);
});

export default redis;
