import express, { Application, Request, Response, NextFunction } from "express";
import dotenv from "dotenv";
import apiRouter from "./routes/url.routes";
import redirectRouter from "./routes/redirect.routes";

// Load environment variables as early as possible
dotenv.config();

// ─── Express Application ─────────────────────────────────
const app: Application = express();

// ─── Middleware ───────────────────────────────────────────
// Parse incoming JSON request bodies
app.use(express.json());

// Parse URL-encoded bodies (for form submissions, if any)
app.use(express.urlencoded({ extended: true }));

// Basic request logger (in development)
if (process.env.NODE_ENV === "development") {
  app.use((req: Request, _res: Response, next: NextFunction) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
  });
}

// ─── Routes ───────────────────────────────────────────────
// IMPORTANT: Order matters here.
// /api must be registered BEFORE the redirect router,
// otherwise GET /api/... would match the /:shortCode wildcard.

// Health check at root level so it doesn't get caught by /:shortCode
app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
    service: "ScaleURL API",
  });
});

// API routes: /api/urls, /api/urls/:shortCode
app.use("/api", apiRouter);

// Root redirect: /:shortCode (the hot path)
app.use("/", redirectRouter);

// ─── 404 Handler ─────────────────────────────────────────
// Catches any route that doesn't match above handlers
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    message: "The requested endpoint does not exist.",
  });
});

// ─── Global Error Handler ─────────────────────────────────
// Express catches errors passed via next(err) here.
// This is the last line of defense for unhandled errors.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[Unhandled Error]", err);
  res.status(500).json({
    error: "Internal Server Error",
    message:
      process.env.NODE_ENV === "production"
        ? "Something went wrong. Please try again later."
        : err.message,
  });
});

export default app;
