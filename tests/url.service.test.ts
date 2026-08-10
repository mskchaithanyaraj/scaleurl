// ─── URL Service Unit Tests ───────────────────────────────
// These tests verify the business logic in isolation.
// Both the repository (MySQL) and Redis are mocked so:
//   - Tests run instantly without any infrastructure
//   - We can simulate cache hits, misses, and Redis failures

import * as urlService from "../src/services/url.service";
import * as urlRepo from "../src/repositories/url.repository";

// ── Mock the repository (MySQL) ───────────────────────────
jest.mock("../src/repositories/url.repository");
const mockRepo = urlRepo as jest.Mocked<typeof urlRepo>;

// ── Mock Redis (ioredis) ──────────────────────────────────
// We mock the entire module so no real Redis connection is made.
jest.mock("../src/config/redis", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  },
}));

// Import the mocked redis AFTER the mock is set up
import redis from "../src/config/redis";
const mockRedis = redis as jest.Mocked<typeof redis>;

// ─── Test Data ────────────────────────────────────────────
const MOCK_URL_RECORD = {
  id: BigInt(1),
  shortCode: "aB92xK",
  originalUrl: "https://example.com/very/long/url",
  expiresAt: null,
  clickCount: BigInt(0),
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

// ─── createShortUrl ───────────────────────────────────────
describe("urlService.createShortUrl", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("creates a short URL with auto-generated code", async () => {
    mockRepo.existsByShortCode.mockResolvedValue(false);
    mockRepo.create.mockResolvedValue(MOCK_URL_RECORD);
    mockRedis.set.mockResolvedValue("OK");

    const result = await urlService.createShortUrl({
      url: "https://example.com/very/long/url",
    });

    expect(result.originalUrl).toBe("https://example.com/very/long/url");
    expect(result.shortCode).toBeDefined();
    expect(result.shortUrl).toContain(result.shortCode);
    expect(mockRepo.create).toHaveBeenCalledTimes(1);
  });

  test("creates a short URL with a custom alias", async () => {
    const aliasRecord = { ...MOCK_URL_RECORD, shortCode: "myalias" };
    mockRepo.existsByShortCode.mockResolvedValue(false);
    mockRepo.create.mockResolvedValue(aliasRecord);
    mockRedis.set.mockResolvedValue("OK");

    const result = await urlService.createShortUrl({
      url: "https://github.com",
      alias: "myalias",
    });

    expect(result.shortCode).toBe("myalias");
    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ shortCode: "myalias" })
    );
  });

  test("throws ConflictError when alias already exists", async () => {
    mockRepo.existsByShortCode.mockResolvedValue(true);

    await expect(
      urlService.createShortUrl({ url: "https://example.com", alias: "taken" })
    ).rejects.toThrow(urlService.ConflictError);

    expect(mockRepo.create).not.toHaveBeenCalled();
  });

  test("throws ValidationError for invalid URL (no protocol)", async () => {
    await expect(
      urlService.createShortUrl({ url: "not-a-valid-url" })
    ).rejects.toThrow(urlService.ValidationError);
  });

  test("throws ValidationError for invalid URL (ftp protocol)", async () => {
    await expect(
      urlService.createShortUrl({ url: "ftp://example.com" })
    ).rejects.toThrow(urlService.ValidationError);
  });

  test("throws ValidationError for alias that is too short", async () => {
    await expect(
      urlService.createShortUrl({ url: "https://example.com", alias: "ab" })
    ).rejects.toThrow(urlService.ValidationError);
  });

  test("throws ValidationError for alias with invalid characters", async () => {
    await expect(
      urlService.createShortUrl({
        url: "https://example.com",
        alias: "my alias!",
      })
    ).rejects.toThrow(urlService.ValidationError);
  });

  test("throws ValidationError for expiresAt in the past", async () => {
    await expect(
      urlService.createShortUrl({
        url: "https://example.com",
        expiresAt: "2020-01-01T00:00:00Z", // past date
      })
    ).rejects.toThrow(urlService.ValidationError);
  });

  test("retries code generation on collision (second attempt succeeds)", async () => {
    // First call: code exists (collision), second call: code is free
    mockRepo.existsByShortCode
      .mockResolvedValueOnce(true)   // collision
      .mockResolvedValueOnce(false); // success

    mockRepo.create.mockResolvedValue(MOCK_URL_RECORD);
    mockRedis.set.mockResolvedValue("OK");

    const result = await urlService.createShortUrl({
      url: "https://example.com",
    });

    // existsByShortCode should have been called twice (alias check skipped — no alias)
    expect(mockRepo.existsByShortCode).toHaveBeenCalledTimes(2);
    expect(result.shortCode).toBeDefined();
  });
});

// ─── resolveUrl ───────────────────────────────────────────
describe("urlService.resolveUrl", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("returns URL from Redis on cache HIT", async () => {
    mockRedis.get.mockResolvedValue("https://example.com");
    // Still need DB for expiry check when cache hits
    mockRepo.findByShortCode.mockResolvedValue(MOCK_URL_RECORD);
    mockRepo.incrementClickCount.mockResolvedValue(undefined);

    const url = await urlService.resolveUrl("aB92xK");

    expect(url).toBe("https://example.com");
    expect(mockRedis.get).toHaveBeenCalledWith("url:aB92xK");
  });

  test("queries MySQL and populates cache on cache MISS", async () => {
    mockRedis.get.mockResolvedValue(null); // Cache MISS
    mockRepo.findByShortCode.mockResolvedValue(MOCK_URL_RECORD);
    mockRedis.set.mockResolvedValue("OK");
    mockRepo.incrementClickCount.mockResolvedValue(undefined);

    const url = await urlService.resolveUrl("aB92xK");

    expect(url).toBe("https://example.com/very/long/url");
    expect(mockRepo.findByShortCode).toHaveBeenCalledWith("aB92xK");
    // Cache should be populated after a miss
    expect(mockRedis.set).toHaveBeenCalledWith(
      "url:aB92xK",
      "https://example.com/very/long/url",
      "EX",
      expect.any(Number)
    );
  });

  test("throws NotFoundError when short code doesn't exist", async () => {
    mockRedis.get.mockResolvedValue(null);
    mockRepo.findByShortCode.mockResolvedValue(null);

    await expect(urlService.resolveUrl("notexist")).rejects.toThrow(
      urlService.NotFoundError
    );
  });

  test("throws GoneError when URL has expired", async () => {
    mockRedis.get.mockResolvedValue(null);
    const expiredRecord = {
      ...MOCK_URL_RECORD,
      expiresAt: new Date("2020-01-01"), // past date
    };
    mockRepo.findByShortCode.mockResolvedValue(expiredRecord);
    mockRedis.set.mockResolvedValue("OK");
    mockRedis.del.mockResolvedValue(1);

    await expect(urlService.resolveUrl("temp123")).rejects.toThrow(
      urlService.GoneError
    );
    // Expired URL should be evicted from cache
    expect(mockRedis.del).toHaveBeenCalledWith("url:temp123");
  });

  test("falls back to MySQL when Redis throws (graceful degradation)", async () => {
    mockRedis.get.mockRejectedValue(new Error("Redis connection refused"));
    mockRepo.findByShortCode.mockResolvedValue(MOCK_URL_RECORD);
    mockRedis.set.mockResolvedValue("OK");
    mockRepo.incrementClickCount.mockResolvedValue(undefined);

    // Should NOT throw — should fall back to MySQL silently
    const url = await urlService.resolveUrl("aB92xK");
    expect(url).toBe("https://example.com/very/long/url");
    expect(mockRepo.findByShortCode).toHaveBeenCalled();
  });
});

// ─── getUrlStats ──────────────────────────────────────────
describe("urlService.getUrlStats", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("returns correct stats for an existing URL", async () => {
    const recordWithClicks = { ...MOCK_URL_RECORD, clickCount: BigInt(42) };
    mockRepo.findByShortCode.mockResolvedValue(recordWithClicks);

    const stats = await urlService.getUrlStats("aB92xK");

    expect(stats.shortCode).toBe("aB92xK");
    expect(stats.clickCount).toBe(42); // BigInt converted to number
    expect(stats.isExpired).toBe(false);
  });

  test("marks expired URLs as isExpired: true", async () => {
    const expiredRecord = {
      ...MOCK_URL_RECORD,
      expiresAt: new Date("2020-01-01"),
    };
    mockRepo.findByShortCode.mockResolvedValue(expiredRecord);

    const stats = await urlService.getUrlStats("aB92xK");
    expect(stats.isExpired).toBe(true);
  });

  test("throws NotFoundError for non-existent short code", async () => {
    mockRepo.findByShortCode.mockResolvedValue(null);

    await expect(urlService.getUrlStats("notexist")).rejects.toThrow(
      urlService.NotFoundError
    );
  });
});
