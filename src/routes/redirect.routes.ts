import { Router } from "express";
import * as urlController from "../controllers/url.controller";

// ─── Redirect Routes ─────────────────────────────────────
// Mounted at / (root) in app.ts.
// This is the "hot path" — called on EVERY redirect.
//
// Important: This router must be mounted AFTER the /api router
// so that /api/* routes are not accidentally captured here.

const router = Router();

// GET /:shortCode → redirect to original URL
// This handles patterns like:
//   /aB92xK  → https://youtube.com/...
//   /github  → https://github.com/
router.get("/:shortCode", urlController.redirect);

export default router;
