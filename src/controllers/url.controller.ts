import { Request, Response, NextFunction } from "express";
import * as urlService from "../services/url.service";
import {
  ValidationError,
  ConflictError,
  NotFoundError,
  GoneError,
} from "../services/url.service";

// ─── URL Controller ──────────────────────────────────────
// Controllers handle HTTP concerns only:
//   - Parse request body / params
//   - Call the appropriate service function
//   - Map service results / errors to HTTP responses
//
// No business logic lives here — that belongs in the service.

// ─── POST /api/urls ──────────────────────────────────────
/**
 * Create a new short URL.
 *
 * Request body:
 *   { url: string, alias?: string, expiresAt?: string }
 *
 * Responses:
 *   201 Created    → { shortCode, shortUrl, originalUrl, expiresAt, createdAt }
 *   400 Bad Request → validation error
 *   409 Conflict    → alias already taken
 *   500 Internal    → unexpected error
 */
export async function createUrl(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { url, alias, expiresAt } = req.body as {
      url?: string;
      alias?: string;
      expiresAt?: string;
    };

    if (!url) {
      res.status(400).json({
        error: "Bad Request",
        message: "The `url` field is required.",
      });
      return;
    }

    const result = await urlService.createShortUrl({ url, alias, expiresAt });

    res.status(201).json({
      shortCode: result.shortCode,
      shortUrl: result.shortUrl,
      originalUrl: result.originalUrl,
      expiresAt: result.expiresAt,
      createdAt: result.createdAt,
    });
  } catch (err) {
    if (err instanceof ValidationError) {
      res.status(400).json({ error: "Bad Request", message: err.message });
    } else if (err instanceof ConflictError) {
      res.status(409).json({ error: "Conflict", message: err.message });
    } else {
      next(err);
    }
  }
}

// ─── GET /api/urls/:shortCode ────────────────────────────
/**
 * Get stats for a short URL.
 *
 * Responses:
 *   200 OK       → { shortCode, originalUrl, shortUrl, clickCount, expiresAt, createdAt, isExpired }
 *   404 Not Found
 */
export async function getStats(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const shortCode = req.params.shortCode as string;
    const stats = await urlService.getUrlStats(shortCode);
    res.status(200).json(stats);
  } catch (err) {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: "Not Found", message: err.message });
    } else {
      next(err);
    }
  }
}

// ─── GET /:shortCode (redirect) ───────────────────────────
/**
 * Redirect to the original URL for a short code.
 *
 * This is the HOT PATH — called on every redirect.
 * It implements the cache-aside pattern via the service layer.
 *
 * Responses:
 *   302 Found      → Redirect to original URL
 *   404 Not Found  → Short code doesn't exist
 *   410 Gone       → URL has expired
 */
export async function redirect(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const shortCode = req.params.shortCode as string;
    const originalUrl = await urlService.resolveUrl(shortCode);

    // 302 Found: temporary redirect
    // (Use 301 only if you're sure the redirect should be permanent —
    //  browsers cache 301s aggressively, which breaks expiration logic)
    res.redirect(302, originalUrl);
  } catch (err) {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: "Not Found", message: err.message });
    } else if (err instanceof GoneError) {
      res.status(410).json({ error: "Gone", message: err.message });
    } else {
      next(err);
    }
  }
}
