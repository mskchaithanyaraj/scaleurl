import { Url } from "@prisma/client";
import redis from "../config/redis";
import * as urlRepo from "../repositories/url.repository";
import { generateShortCode, isValidAlias, isValidUrl } from "../utils/shortCode";

// ─── URL Service ─────────────────────────────────────────
// The service layer owns all business logic.
// It coordinates between Redis (cache) and MySQL (persistence).
//
// KEY DESIGN DECISIONS:
//
// 1. Cache-aside pattern (lazy loading):
//    - We never pre-populate the cache.
//    - On a cache miss, we load from DB and write to cache.
//    - The DB is always the source of truth.
//
// 2. Redis failures are non-fatal:
//    - If Redis is down, we fall through to MySQL.
//    - This is graceful degradation — the service stays alive
//      but at higher DB load.
//
// 3. TTL strategy:
//    - Default TTL: 1 hour (REDIS_DEFAULT_TTL env var)
//    - If URL expires sooner than 1 hour, we use expiresAt - now
//    - This prevents serving expired URLs from cache.

const DEFAULT_TTL = parseInt(process.env.REDIS_DEFAULT_TTL ?? "3600", 10);
const CACHE_KEY_PREFIX = "url:";

// ─── Custom Error Types ───────────────────────────────────

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class GoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoneError";
  }
}

// ─── Types ───────────────────────────────────────────────

export interface CreateUrlInput {
  url: string;
  alias?: string;
  expiresAt?: string; // ISO 8601 string from request body
}

export interface ShortUrlResult {
  shortCode: string;
  shortUrl: string;
  originalUrl: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface UrlStats {
  shortCode: string;
  originalUrl: string;
  shortUrl: string;
  clickCount: number;
  expiresAt: string | null;
  createdAt: string;
  isExpired: boolean;
}

// ─── Helpers ─────────────────────────────────────────────

function buildShortUrl(shortCode: string): string {
  const base = process.env.BASE_URL ?? "http://localhost:3000";
  return `${base}/${shortCode}`;
}

function cacheKey(shortCode: string): string {
  return `${CACHE_KEY_PREFIX}${shortCode}`;
}

/**
 * Computes the Redis TTL for a URL:
 *   - If URL expires before default TTL → use seconds until expiry
 *   - Otherwise → use default TTL
 *   - Never cache an already-expired URL
 *
 * @returns TTL in seconds, or -1 if the URL is already expired
 */
function computeTtl(expiresAt: Date | null): number {
  if (!expiresAt) return DEFAULT_TTL;

  const secondsUntilExpiry = Math.floor(
    (expiresAt.getTime() - Date.now()) / 1000
  );

  if (secondsUntilExpiry <= 0) return -1; // already expired
  return Math.min(secondsUntilExpiry, DEFAULT_TTL);
}

// ─── Service Functions ────────────────────────────────────

/**
 * Creates a new short URL.
 *
 * Flow:
 *   1. Validate the original URL
 *   2. If alias provided → validate and check uniqueness
 *   3. If no alias → generate unique Base62 code (retry on collision)
 *   4. Save to MySQL
 *   5. Warm the Redis cache immediately (optional, avoids first-hit miss)
 *
 * @param input - { url, alias?, expiresAt? }
 * @returns ShortUrlResult with the generated shortCode and shortUrl
 * @throws ValidationError - invalid URL or alias format
 * @throws ConflictError - alias already exists
 */
export async function createShortUrl(
  input: CreateUrlInput
): Promise<ShortUrlResult> {
  const { url, alias, expiresAt: expiresAtStr } = input;

  // ── Step 1: Validate original URL ──────────────────────
  if (!url || !isValidUrl(url)) {
    throw new ValidationError(
      "Invalid URL. Must start with http:// or https://"
    );
  }

  // ── Step 2: Parse & validate expiration ────────────────
  let expiresAt: Date | null = null;
  if (expiresAtStr) {
    expiresAt = new Date(expiresAtStr);
    if (isNaN(expiresAt.getTime())) {
      throw new ValidationError(
        "Invalid expiresAt. Must be a valid ISO 8601 datetime string."
      );
    }
    if (expiresAt <= new Date()) {
      throw new ValidationError("expiresAt must be in the future.");
    }
  }

  // ── Step 3: Determine short code ───────────────────────
  let shortCode: string;

  if (alias) {
    // Custom alias path
    if (!isValidAlias(alias)) {
      throw new ValidationError(
        "Invalid alias. Must be 3-20 alphanumeric characters or hyphens, " +
          "and cannot start or end with a hyphen."
      );
    }

    const exists = await urlRepo.existsByShortCode(alias);
    if (exists) {
      throw new ConflictError(
        `Alias "${alias}" is already taken. Please choose a different alias.`
      );
    }

    shortCode = alias;
  } else {
    // Auto-generate path — retry up to 5 times on collision
    // Collision probability per attempt: N / 62^6
    // At 1M URLs: ~0.002% — virtually guaranteed to succeed on first try
    let attempts = 0;
    do {
      shortCode = generateShortCode();
      attempts++;
      if (attempts > 5) {
        throw new Error(
          "Failed to generate a unique short code after 5 attempts. Please try again."
        );
      }
    } while (await urlRepo.existsByShortCode(shortCode));
  }

  // ── Step 4: Persist to MySQL ────────────────────────────
  const record = await urlRepo.create({ shortCode, originalUrl: url, expiresAt });

  // ── Step 5: Warm the cache (cache-write on create) ─────
  // This is an optional optimization: the first request won't be a miss.
  // Some teams skip this to keep create() simpler.
  const ttl = computeTtl(record.expiresAt);
  if (ttl > 0) {
    try {
      await redis.set(cacheKey(shortCode), url, "EX", ttl);
    } catch (err) {
      // Non-fatal: cache warm failure doesn't break the response
      console.warn("[Redis] Cache warm failed on create:", err);
    }
  }

  return {
    shortCode: record.shortCode,
    shortUrl: buildShortUrl(record.shortCode),
    originalUrl: record.originalUrl,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

/**
 * Resolves a short code to its original URL.
 * This is the CACHE-ASIDE (lazy loading) pattern:
 *
 *   1. Check Redis → HIT: return URL immediately
 *   2. MISS → query MySQL
 *   3. If found in MySQL → write to Redis for next time
 *   4. Check expiration → 410 Gone if expired
 *   5. Increment click count (fire-and-forget)
 *   6. Return the original URL for redirect
 *
 * @param shortCode - The short code to resolve
 * @returns The original URL string
 * @throws NotFoundError - short code doesn't exist
 * @throws GoneError - URL has expired
 */
export async function resolveUrl(shortCode: string): Promise<string> {
  // ── Step 1: Check Redis (Cache-Aside) ──────────────────
  let originalUrl: string | null = null;
  let fromCache = false;

  try {
    const cached = await redis.get(cacheKey(shortCode));
    if (cached) {
      // ✅ CACHE HIT — serve from Redis, never touch MySQL
      originalUrl = cached;
      fromCache = true;
      console.log(`[Cache] HIT  → url:${shortCode}`);
    } else {
      console.log(`[Cache] MISS → url:${shortCode}`);
    }
  } catch (err) {
    // Redis is down — fall through to MySQL (graceful degradation)
    console.error("[Redis] Get failed, falling back to MySQL:", err);
  }

  // ── Step 2: Cache MISS → Query MySQL ───────────────────
  let dbRecord: Url | null = null;

  if (!fromCache) {
    dbRecord = await urlRepo.findByShortCode(shortCode);

    if (!dbRecord) {
      throw new NotFoundError(`Short code "${shortCode}" not found.`);
    }

    originalUrl = dbRecord.originalUrl;

    // ── Step 3: Populate cache (lazy write-on-miss) ─────
    const ttl = computeTtl(dbRecord.expiresAt);
    if (ttl > 0) {
      try {
        await redis.set(cacheKey(shortCode), originalUrl, "EX", ttl);
        console.log(`[Cache] SET  → url:${shortCode} (TTL: ${ttl}s)`);
      } catch (err) {
        console.warn("[Redis] Set failed after MySQL lookup:", err);
      }
    }
  }

  // ── Step 4: Check URL expiration ────────────────────────
  // We check expiration AFTER the cache lookup.
  // The cache TTL is set to min(expiresAt, default) so the key
  // auto-expires before the URL does — but we double-check here
  // to be safe (e.g., if the record was just cached with wrong TTL).
  if (fromCache) {
    // Re-fetch from DB only if cache hit, to check expiration
    // (we don't store expiresAt in cache, just the URL string)
    dbRecord = await urlRepo.findByShortCode(shortCode);
    if (!dbRecord) {
      throw new NotFoundError(`Short code "${shortCode}" not found.`);
    }
  }

  if (dbRecord!.expiresAt && dbRecord!.expiresAt < new Date()) {
    // Also evict from cache so it doesn't serve stale data
    try {
      await redis.del(cacheKey(shortCode));
    } catch {}
    throw new GoneError(
      `Short URL "${shortCode}" has expired and is no longer available.`
    );
  }

  // ── Step 5: Increment click count (fire-and-forget) ────
  // We do NOT await this — redirect latency shouldn't depend on DB write.
  // If this fails, the click count may be slightly off, which is acceptable
  // for a v1 analytics system.
  urlRepo.incrementClickCount(shortCode).catch((err) => {
    console.error("[DB] Click count increment failed:", err);
  });

  return originalUrl!;
}

/**
 * Returns stats for a given short code.
 *
 * @param shortCode - The short code to look up
 * @returns UrlStats object with click count, expiry, etc.
 * @throws NotFoundError - short code doesn't exist
 */
export async function getUrlStats(shortCode: string): Promise<UrlStats> {
  const record = await urlRepo.findByShortCode(shortCode);

  if (!record) {
    throw new NotFoundError(`Short code "${shortCode}" not found.`);
  }

  const isExpired = record.expiresAt ? record.expiresAt < new Date() : false;

  return {
    shortCode: record.shortCode,
    originalUrl: record.originalUrl,
    shortUrl: buildShortUrl(record.shortCode),
    clickCount: Number(record.clickCount), // BigInt → number
    expiresAt: record.expiresAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    isExpired,
  };
}
