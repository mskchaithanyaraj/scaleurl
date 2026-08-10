# ScaleURL — Distributed URL Shortener

> A production-ready URL shortening service demonstrating REST API design, MySQL persistence, Redis caching, and the cache-aside pattern.

---

## Table of Contents

1. [What is ScaleURL?](#1-what-is-scaleurl)
2. [Tech Stack](#2-tech-stack)
3. [Architecture Overview](#3-architecture-overview)
4. [Getting Started](#4-getting-started)
5. [API Reference](#5-api-reference)
6. [Core Concepts Explained](#6-core-concepts-explained)
   - [Cache-Aside Pattern](#cache-aside-pattern)
   - [Redis TTL Strategy](#redis-ttl-strategy)
   - [Database Indexing](#database-indexing)
   - [Short Code Generation](#short-code-generation)
   - [URL Expiration](#url-expiration)
   - [Click Count Analytics](#click-count-analytics)
   - [Graceful Degradation](#graceful-degradation)
7. [Project Structure](#7-project-structure)
8. [Database Design](#8-database-design)
9. [Testing](#9-testing)
10. [Concepts You Should Be Able to Explain](#10-concepts-you-should-be-able-to-explain)

---

## 1. What is ScaleURL?

ScaleURL takes a long URL like:

```
https://www.youtube.com/watch?v=abc123&feature=shared&t=320
```

and shortens it to:

```
http://localhost:3000/aB92xK
```

When a user visits `http://localhost:3000/aB92xK`, they are **instantly redirected** to the original URL.

The interesting engineering challenge is making that redirect fast — even under high traffic — which is why we use **Redis as a cache** in front of **MySQL**.

---

## 2. Tech Stack

| Layer | Technology | Why |
|-------|-----------|-----|
| Runtime | Node.js | Fast I/O, large ecosystem |
| Language | TypeScript | Type safety, better IDE support |
| API | Express.js | Minimal, well-understood HTTP framework |
| Database | MySQL 8 | Relational, ACID-compliant, indexed lookups |
| Cache | Redis 7 | In-memory, sub-millisecond reads |
| ORM | Prisma | Type-safe DB client, migrations |
| Testing | Jest + Supertest | Unit and integration tests |
| Containers | Docker Compose | Run MySQL + Redis locally without installing anything |

---

## 3. Architecture Overview

```
                         User
                           │
                           ▼
                  ┌─────────────────┐
                  │   Node.js API   │
                  │    Express      │
                  └────────┬────────┘
                           │
                 ┌─────────┴─────────┐
                 │                   │
                 ▼                   ▼
            ┌─────────┐        ┌──────────┐
            │  Redis  │        │  MySQL   │
            │  Cache  │        │ Database │
            └─────────┘        └──────────┘
```

**Redis** is the fast lane — if the URL is in cache, MySQL is never touched.

**MySQL** is the source of truth — Redis can be wiped and rebuilt from MySQL at any time.

---

## 4. Getting Started

### Prerequisites

- [Node.js 18+](https://nodejs.org)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/)

### Step 1 — Clone and install

```bash
git clone https://github.com/yourname/scaleurl.git
cd scaleurl
npm install
```

### Step 2 — Configure environment

```bash
cp .env.example .env
# Edit .env if needed (defaults work out of the box with Docker Compose)
```

### Step 3 — Start MySQL and Redis via Docker

```bash
docker-compose up -d
```

This starts:
- MySQL on `localhost:3306`
- Redis on `localhost:6379`

Verify both are healthy:
```bash
docker-compose ps
```

### Step 4 — Run database migrations

```bash
npx prisma migrate dev --name init
```

This creates the `urls` table with all indexes in MySQL.

### Step 5 — Start the development server

```bash
npm run dev
```

The server starts on `http://localhost:3000`.

```
╔══════════════════════════════════════════╗
║           ScaleURL is running            ║
║  Server  → http://localhost:3000         ║
║  Health  → http://localhost:3000/health  ║
╚══════════════════════════════════════════╝
```

### Step 6 — Test it

```bash
# Create a short URL
curl -X POST http://localhost:3000/api/urls \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.youtube.com/watch?v=abc123"}'

# Response:
# { "shortCode": "aB92xK", "shortUrl": "http://localhost:3000/aB92xK", ... }

# Follow the redirect
curl -L http://localhost:3000/aB92xK

# Get stats
curl http://localhost:3000/api/urls/aB92xK
```

---

## 5. API Reference

### `GET /health`

Health check endpoint.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "timestamp": "2026-08-10T14:00:00.000Z",
  "service": "ScaleURL API"
}
```

---

### `POST /api/urls` — Create Short URL

**Request Body:**
```json
{
  "url": "https://example.com/very/long/url",
  "alias": "my-link",          // optional: custom alias (3-20 chars)
  "expiresAt": "2027-01-01T00:00:00Z"  // optional: ISO 8601 expiry
}
```

**Response `201 Created`:**
```json
{
  "shortCode": "aB92xK",
  "shortUrl": "http://localhost:3000/aB92xK",
  "originalUrl": "https://example.com/very/long/url",
  "expiresAt": null,
  "createdAt": "2026-08-10T14:00:00.000Z"
}
```

**Error Responses:**
| Status | Reason |
|--------|--------|
| `400 Bad Request` | Missing/invalid URL, invalid alias format, past expiry |
| `409 Conflict` | Custom alias already exists |

---

### `GET /:shortCode` — Redirect

**Example:** `GET /aB92xK`

| Status | Meaning |
|--------|---------|
| `302 Found` | Redirect to original URL |
| `404 Not Found` | Short code doesn't exist |
| `410 Gone` | URL has expired |

> **Why 302, not 301?**
> 301 is a permanent redirect — browsers cache it forever and won't re-check the server. This would break URL expiration (the browser would redirect to the expired URL indefinitely). 302 is temporary, so every request comes back to the server.

---

### `GET /api/urls/:shortCode` — Get Stats

**Example:** `GET /api/urls/aB92xK`

**Response `200 OK`:**
```json
{
  "shortCode": "aB92xK",
  "originalUrl": "https://example.com/very/long/url",
  "shortUrl": "http://localhost:3000/aB92xK",
  "clickCount": 42,
  "expiresAt": null,
  "createdAt": "2026-08-10T14:00:00.000Z",
  "isExpired": false
}
```

---

## 6. Core Concepts Explained

### Cache-Aside Pattern

This is the **most important design decision** in ScaleURL.

The cache-aside (also called lazy-loading) pattern means:
1. The application is responsible for managing the cache
2. The cache is only populated when data is requested (not upfront)
3. If the cache doesn't have data, fetch from DB and store in cache

```
GET /:shortCode
      │
      ▼
  Redis GET url:{shortCode}
      │
   ┌──┴──┐
   │     │
  HIT   MISS
   │     │
   │     ▼
   │   MySQL → SELECT WHERE short_code = ?
   │     │
   │     ▼
   │   Redis SET url:{shortCode} EX {ttl}
   │     │
   └──┬──┘
      │
      ▼
  Check expiration
      │
   ┌──┴──────────┐
   │             │
 Valid        Expired
   │             │
   ▼             ▼
increment     410 Gone
click_count
   │
   ▼
302 Redirect
```

**Why this is powerful:**

Imagine 10,000 users visit `/aB92xK` after it goes viral:

| Without Redis | With Redis (cache-aside) |
|--------------|--------------------------|
| 10,000 MySQL queries | ~1 MySQL query (first miss) |
| High DB load | Minimal DB load |
| Slower at scale | Sub-millisecond cache hits |

The cache-aside pattern is used by Instagram, Twitter, and virtually every high-traffic web service.

---

### Redis TTL Strategy

Redis keys don't live forever in ScaleURL — they have a **Time-To-Live (TTL)**.

```
Default TTL = 1 hour (3600 seconds)

If URL expires in 30 minutes:
  TTL = min(30 min, 1 hour) = 30 minutes

If URL expires in 3 hours:
  TTL = min(3 hours, 1 hour) = 1 hour

If URL never expires:
  TTL = 1 hour (default)
```

**Why cap the TTL?**

Without TTL, a URL cached today would be served from Redis even after it expires. By setting TTL to `min(expiresAt - now, defaultTTL)`, we guarantee Redis never serves a URL past its expiry time.

**What happens when TTL expires?**

```
Redis key expires
      ↓
Next request: Cache MISS
      ↓
MySQL lookup
      ↓
Redis re-populated (if still valid)
```

This teaches the concept of **stale data** and **cache invalidation** — one of the hardest problems in distributed systems.

---

### Database Indexing

Every redirect executes this query:

```sql
SELECT * FROM urls WHERE short_code = 'aB92xK';
```

Without an index, MySQL scans every row in the table (**O(n) full table scan**):

```
Row 1: short_code = "xyz123" ✗
Row 2: short_code = "abc456" ✗
Row 3: short_code = "aB92xK" ✓  ← found after checking 3 rows
...
Row 1,000,000: (never reached)
```

With the `@@index([shortCode])` defined in the Prisma schema, MySQL builds a **B-Tree index** — a sorted tree structure that finds any value in **O(log n)** steps:

```
Index (B-Tree)
  ├── aB92xK → row pointer ✓ (found in ~20 comparisons at 1M rows)
  ├── github → row pointer
  └── temp123 → row pointer
```

**Key insight:**

Redis and MySQL indexes solve **different problems**:
- **MySQL Index**: Makes the DB query efficient (O(log n) instead of O(n))
- **Redis**: Avoids the DB query altogether for cache hits

Both are needed. Redis doesn't make MySQL indexing irrelevant — cache misses still hit MySQL and must be fast.

---

### Short Code Generation

ScaleURL generates 6-character Base62 codes:

```
Alphabet: a-z (26) + A-Z (26) + 0-9 (10) = 62 characters
Length: 6 characters

Possible codes: 62^6 = 56,800,235,584 (~56 billion)
```

**Collision probability:**

At 1 million stored URLs, the probability of a collision on the next insert is:

```
P(collision) = N / 62^6 = 1,000,000 / 56,800,235,584 ≈ 0.0018%
```

That's essentially zero. The retry-on-collision approach (generate → check DB → retry if exists) works perfectly at this scale.

For a future distributed version with millions of writes per second, you'd switch to:
- **Snowflake-style IDs** (timestamp + machine ID + sequence) → Base62 encode
- **Pre-generated ID pools** in Redis
- **Counter-based partitioned ranges** per server

**Why Base62 instead of Base64?**

Base64 uses `+` and `/` which are special characters in URLs. Base62 uses only `a-z`, `A-Z`, `0-9` — all URL-safe.

---

### URL Expiration

URLs can be set to expire:

```json
{
  "url": "https://example.com",
  "expiresAt": "2026-12-31T23:59:59Z"
}
```

Expiration is checked at **request time**, not on a background schedule:

```typescript
if (record.expiresAt && record.expiresAt < new Date()) {
  throw new GoneError("URL has expired");
}
```

**Why check at request time (v1 approach)?**

Building a background cleanup service adds complexity:
- Need a cron job or message queue
- Risk of race conditions (what if it deletes a URL mid-request?)
- More infrastructure to manage

For v1, lazy expiry check is simpler and correct. A background cleanup job can be added later to reclaim DB space.

**HTTP 410 vs 404:**

- `404 Not Found` — the resource never existed
- `410 Gone` — the resource existed but has been permanently removed

Using the correct HTTP status code matters for:
- Search engine crawlers (they stop indexing 410 pages)
- API consumers (different retry behavior)
- Debugging (easier to distinguish "wrong code" from "expired URL")

---

### Click Count Analytics

Every redirect increments the click counter:

```typescript
// Fire-and-forget — we don't await this
urlRepo.incrementClickCount(shortCode).catch(err => {
  console.error("Click count increment failed:", err);
});
```

**Why fire-and-forget (not awaited)?**

Redirect latency should not depend on a write to MySQL. The user experience is:
```
Request → Redis → 302 Redirect  ← measured latency ends here
                        ↓
                  MySQL write   ← happens asynchronously
```

If the increment fails (DB timeout, etc.), the click count is slightly off. This is an acceptable trade-off for v1 analytics.

**Why atomic increment?**

```typescript
data: { clickCount: { increment: 1 } }
```

Prisma generates: `UPDATE urls SET click_count = click_count + 1 WHERE short_code = ?`

This is **atomic** — if 100 requests hit the same URL simultaneously, MySQL guarantees each increment is applied correctly. Without atomic increment, two concurrent reads of `click_count = 5` would both write `6` instead of `7`.

---

### Graceful Degradation

ScaleURL continues working even if Redis goes down:

```typescript
try {
  const cached = await redis.get(cacheKey(shortCode));
  if (cached) return cached; // Cache HIT
} catch (err) {
  // Redis is down → fall through to MySQL
  console.error("[Redis] Get failed, falling back to MySQL:", err);
}

// Cache MISS or Redis failure → MySQL
const record = await urlRepo.findByShortCode(shortCode);
```

**Redis is a performance optimization, not a critical dependency.**

This design principle is important: the system degrades gracefully (higher DB load) rather than failing completely (returning 500 errors) when Redis is unavailable.

In production, you'd add:
- Alerts when Redis is down (high DB load detected)
- Circuit breaker pattern (stop trying Redis after N failures, re-enable after M seconds)

---

## 7. Project Structure

```
scaleurl/
│
├── src/
│   ├── config/
│   │   ├── db.ts           # Prisma client singleton
│   │   └── redis.ts        # ioredis client singleton
│   │
│   ├── controllers/
│   │   └── url.controller.ts   # HTTP request/response handling
│   │
│   ├── repositories/
│   │   └── url.repository.ts   # MySQL operations (via Prisma)
│   │
│   ├── routes/
│   │   ├── url.routes.ts       # /api/* and /health routes
│   │   └── redirect.routes.ts  # /:shortCode redirect route
│   │
│   ├── services/
│   │   └── url.service.ts      # Business logic + cache-aside
│   │
│   ├── utils/
│   │   └── shortCode.ts        # Base62 generator + validators
│   │
│   ├── app.ts              # Express app (middleware + routes)
│   └── server.ts           # HTTP server + graceful shutdown
│
├── prisma/
│   └── schema.prisma       # Database schema + migrations
│
├── tests/
│   ├── url.service.test.ts # Unit tests (service layer)
│   └── url.routes.test.ts  # Integration tests (HTTP layer)
│
├── docker-compose.yml      # MySQL + Redis containers
├── .env                    # Environment variables (not committed)
├── .env.example            # Template for .env
├── package.json
├── tsconfig.json
└── README.md
```

**The layer separation:**

```
HTTP Request
    │
    ▼
Route (url.routes.ts)
    │  Parses URL pattern, delegates to controller
    ▼
Controller (url.controller.ts)
    │  Parses request body/params, maps errors to HTTP status codes
    ▼
Service (url.service.ts)
    │  Business logic: cache-aside, validation, TTL computation
    ├──▶ Redis (for cache reads/writes)
    ▼
Repository (url.repository.ts)
    │  Raw database operations, no business logic
    ▼
MySQL (via Prisma)
```

---

## 8. Database Design

```sql
CREATE TABLE urls (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    short_code  VARCHAR(20) NOT NULL UNIQUE,  -- ← UNIQUE + INDEX
    original_url TEXT NOT NULL,
    expires_at  DATETIME NULL,               -- NULL = never expires
    click_count BIGINT DEFAULT 0,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Explicit index for O(log n) lookups
CREATE INDEX urls_short_code_idx ON urls(short_code);
```

**Column decisions:**

| Column | Type | Reason |
|--------|------|--------|
| `id` | `BIGINT` | Supports billions of rows without overflow |
| `short_code` | `VARCHAR(20)` | Fixed max length, efficient storage |
| `original_url` | `TEXT` | URLs can be very long |
| `expires_at` | `DATETIME NULL` | NULL = no expiry (more intuitive than a sentinel date) |
| `click_count` | `BIGINT` | Viral URLs can exceed INT range (2.1B) |
| `created_at` | `DATETIME` | Audit trail, debugging |

**The UNIQUE constraint on `short_code` serves two purposes:**
1. **Data integrity** — MySQL rejects duplicate codes at the DB level, even if the application has a bug
2. **Index** — UNIQUE constraints are backed by a B-Tree index in MySQL

---

## 9. Testing

### Run tests

```bash
npm test
```

### Test coverage

```bash
npm run test:coverage
```

### Test strategy

**Unit tests** (`tests/url.service.test.ts`):
- Mock the repository and Redis
- Test pure business logic in isolation
- No infrastructure required — runs in milliseconds

**Integration tests** (`tests/url.routes.test.ts`):
- Mock the service layer
- Test HTTP status codes, response shapes, route matching
- Verifies Express wiring is correct

**What we're NOT testing here (future work):**
- End-to-end tests with a real DB and Redis
- Load testing (k6, Artillery)
- Redis cache hit ratio measurement

---

## 10. Concepts You Should Be Able to Explain

After building ScaleURL, you should be able to explain:

### Backend
- **REST API design**: Resources (`/api/urls`), HTTP methods (GET, POST), status codes (200, 201, 302, 400, 404, 409, 410, 500)
- **Redirects**: 302 vs 301 trade-offs (temporary vs permanent, browser caching implications)
- **Request validation**: Why validate at the service layer, not just the controller

### Database
- **Primary key**: Why `id BIGINT AUTO_INCREMENT` instead of `shortCode` as PK
- **UNIQUE constraint**: Database-level integrity enforcement
- **Index**: B-Tree structure, O(log n) vs O(n) scan trade-off
- **Source of truth**: MySQL owns the data; Redis is a derived cache

### Redis
- **Cache-aside pattern**: Application reads from cache, falls back to DB on miss, writes to cache on miss
- **Cache HIT / MISS**: What happens in each case
- **TTL (Time-To-Live)**: Auto-expiry of cache entries
- **Cache invalidation**: Why `min(expiresAt - now, defaultTTL)` prevents stale data
- **Stale data**: What happens when cache and DB disagree
- **Graceful degradation**: Application continues working when Redis is unavailable

### URL shortener specific
- **Short code generation**: Base62, collision probability, retry strategy
- **Collision handling**: Why you check uniqueness in the DB before inserting
- **Custom aliases**: Uniqueness enforcement via DB constraint
- **Expiration**: 410 Gone vs 404 Not Found, lazy check vs background cleanup

### Performance
- **Why repeated DB reads are expensive**: Disk I/O, connection pool limits, latency
- **Why caching helps**: Memory reads are 100x-1000x faster than disk reads
- **Cache hit ratio**: Formula = (cache hits) / (total requests)
- **Fire-and-forget**: Why click count increment doesn't block the redirect

---

## Resume Description

Once you've built and tested this project, you can accurately write:

> **ScaleURL — URL Shortening Service** | Node.js, TypeScript, Express, MySQL, Redis, Prisma
>
> - Built a URL shortening service with custom aliases, URL expiration, click tracking, and REST APIs (POST /api/urls, GET /:shortCode) using Node.js, Express, and MySQL.
> - Implemented a Redis cache-aside layer for frequently accessed short URLs, reducing repeated MySQL lookups for hot paths.
> - Added unique and indexed short-code lookups in MySQL for efficient URL resolution and alias collision prevention at the database level.
> - Implemented TTL-based caching with smart expiry (min of URL expiry and default TTL) to prevent serving stale data from cache.

---

## Future Improvements (ScaleURL v2)

Once you deeply understand v1, these are natural next steps:

| Feature | Concept |
|---------|---------|
| Rate limiting | Token bucket / sliding window algorithms |
| Background expiry cleanup | Cron jobs, message queues |
| Detailed analytics | Event sourcing, time-series DB (InfluxDB) |
| Redis Cluster | Horizontal cache scaling, consistent hashing |
| Read replicas | MySQL replication, read/write splitting |
| Load balancer | Nginx, multiple Node.js instances |
| Auth + user accounts | JWT, OAuth2, multi-tenancy |
| QR code generation | Additional feature on top of existing API |
