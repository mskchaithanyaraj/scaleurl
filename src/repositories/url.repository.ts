import { Url } from "@prisma/client";
import prisma from "../config/db";

// ─── URL Repository ──────────────────────────────────────
// The repository is the ONLY layer that talks to MySQL.
// It contains no business logic — just raw DB operations.
//
// This separation means:
//   - Tests can mock the repository without a real DB
//   - Switching ORMs only requires changing this file
//   - Service layer stays clean of SQL/Prisma details

export interface CreateUrlData {
  shortCode: string;
  originalUrl: string;
  expiresAt?: Date | null;
}

/**
 * Finds a URL record by its short code.
 * Uses the indexed short_code column for O(log n) lookup.
 *
 * @param shortCode - The short code to look up (e.g. "aB92xK")
 * @returns The Url record, or null if not found
 */
export async function findByShortCode(
  shortCode: string
): Promise<Url | null> {
  return prisma.url.findUnique({
    where: { shortCode },
  });
}

/**
 * Creates a new short URL record in MySQL.
 *
 * @param data - The URL data to insert
 * @returns The created Url record
 * @throws Prisma.PrismaClientKnownRequestError with code P2002 on duplicate shortCode
 */
export async function create(data: CreateUrlData): Promise<Url> {
  return prisma.url.create({
    data: {
      shortCode: data.shortCode,
      originalUrl: data.originalUrl,
      expiresAt: data.expiresAt ?? null,
    },
  });
}

/**
 * Atomically increments the click counter for a short URL.
 * Uses Prisma's atomic increment to avoid race conditions
 * when multiple concurrent requests hit the same short code.
 *
 * Fire-and-forget: callers don't need to await this.
 *
 * @param shortCode - The short code whose click count to increment
 */
export async function incrementClickCount(shortCode: string): Promise<void> {
  await prisma.url.update({
    where: { shortCode },
    data: {
      clickCount: { increment: 1 },
    },
  });
}

/**
 * Checks whether a short code already exists in the database.
 * Used during code generation to detect collisions.
 *
 * @param shortCode - The short code to check
 * @returns true if the code already exists, false otherwise
 */
export async function existsByShortCode(shortCode: string): Promise<boolean> {
  const count = await prisma.url.count({
    where: { shortCode },
  });
  return count > 0;
}

/**
 * Returns all URL records (for admin / debugging use only).
 * Not exposed via the public API.
 */
export async function findAll(): Promise<Url[]> {
  return prisma.url.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}
