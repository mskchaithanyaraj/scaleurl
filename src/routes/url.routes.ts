import { Router } from "express";
import * as urlController from "../controllers/url.controller";

// ─── API Routes ──────────────────────────────────────────
// Mounted at /api/urls in app.ts

const router = Router();

// ── URL API ───────────────────────────────────────────────
// POST /api/urls        → create a short URL
// GET  /api/urls/:code  → get stats for a short URL
router.post("/urls", urlController.createUrl);
router.get("/urls/:shortCode", urlController.getStats);

export default router;
