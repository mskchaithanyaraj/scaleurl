// ─── Integration / Route Tests ───────────────────────────
// These tests exercise the full Express route stack.
// The service layer is mocked so we test routing, HTTP
// status codes, and request/response shapes — not business logic.
// (Business logic is covered in url.service.test.ts)

import request from "supertest";
import app from "../src/app";
import * as urlService from "../src/services/url.service";

// Mock Redis to prevent real connection attempts during tests
jest.mock("../src/config/redis", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    connect: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
    disconnect: jest.fn(),
  },
}));

// Mock the entire service layer
jest.mock("../src/services/url.service");
const mockService = urlService as jest.Mocked<typeof urlService>;

// ─── POST /api/urls ───────────────────────────────────────
describe("POST /api/urls", () => {
  beforeEach(() => jest.clearAllMocks());

  test("returns 201 and shortCode on valid URL", async () => {
    mockService.createShortUrl.mockResolvedValue({
      shortCode: "aB92xK",
      shortUrl: "http://localhost:3000/aB92xK",
      originalUrl: "https://example.com",
      expiresAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const res = await request(app)
      .post("/api/urls")
      .send({ url: "https://example.com" });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      shortCode: "aB92xK",
      shortUrl: "http://localhost:3000/aB92xK",
    });
  });

  test("returns 400 when url field is missing", async () => {
    const res = await request(app).post("/api/urls").send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Bad Request");
  });

  test("returns 400 when url is invalid", async () => {
    mockService.createShortUrl.mockRejectedValue(
      new urlService.ValidationError("Invalid URL")
    );

    const res = await request(app)
      .post("/api/urls")
      .send({ url: "not-a-url" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Bad Request");
  });

  test("returns 409 when alias is already taken", async () => {
    mockService.createShortUrl.mockRejectedValue(
      new urlService.ConflictError("Alias already taken")
    );

    const res = await request(app)
      .post("/api/urls")
      .send({ url: "https://github.com", alias: "github" });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Conflict");
  });

  test("creates a URL with a custom alias", async () => {
    mockService.createShortUrl.mockResolvedValue({
      shortCode: "github",
      shortUrl: "http://localhost:3000/github",
      originalUrl: "https://github.com",
      expiresAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const res = await request(app)
      .post("/api/urls")
      .send({ url: "https://github.com", alias: "github" });

    expect(res.status).toBe(201);
    expect(res.body.shortCode).toBe("github");
  });
});

// ─── GET /:shortCode (redirect) ───────────────────────────
describe("GET /:shortCode", () => {
  beforeEach(() => jest.clearAllMocks());

  test("returns 302 redirect to original URL", async () => {
    mockService.resolveUrl.mockResolvedValue("https://example.com");

    const res = await request(app).get("/aB92xK").redirects(0); // don't follow redirect

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://example.com");
  });

  test("returns 404 for non-existent short code", async () => {
    mockService.resolveUrl.mockRejectedValue(
      new urlService.NotFoundError("Not found")
    );

    const res = await request(app).get("/notexist");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Not Found");
  });

  test("returns 410 for expired URL", async () => {
    mockService.resolveUrl.mockRejectedValue(
      new urlService.GoneError("URL has expired")
    );

    const res = await request(app).get("/expired");
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("Gone");
  });
});

// ─── GET /api/urls/:shortCode (stats) ─────────────────────
describe("GET /api/urls/:shortCode", () => {
  beforeEach(() => jest.clearAllMocks());

  test("returns 200 with stats for existing URL", async () => {
    mockService.getUrlStats.mockResolvedValue({
      shortCode: "aB92xK",
      originalUrl: "https://example.com",
      shortUrl: "http://localhost:3000/aB92xK",
      clickCount: 25,
      expiresAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      isExpired: false,
    });

    const res = await request(app).get("/api/urls/aB92xK");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      shortCode: "aB92xK",
      clickCount: 25,
      isExpired: false,
    });
  });

  test("returns 404 for non-existent short code", async () => {
    mockService.getUrlStats.mockRejectedValue(
      new urlService.NotFoundError("Not found")
    );

    const res = await request(app).get("/api/urls/notexist");
    expect(res.status).toBe(404);
  });
});

// ─── GET /health ──────────────────────────────────────────
describe("GET /health", () => {
  test("returns 200 with status ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("ScaleURL API");
  });
});
