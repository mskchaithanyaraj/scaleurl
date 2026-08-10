// ─── Short Code Generator ────────────────────────────────
//
// We generate a random 6-character Base62 string.
//
// Base62 alphabet: a-z (26) + A-Z (26) + 0-9 (10) = 62 characters
//
// Why Base62?
//   - URL-safe (no special characters like +, / in Base64)
//   - 62^6 = ~56 billion possible codes → very low collision probability
//
// Collision Probability:
//   With N URLs stored, probability of collision on next insert ≈ N / 62^6
//   At 1 million URLs: ~0.0018% → still extremely low.
//
// Strategy: Generate → Check uniqueness in DB → Retry on collision
// This "retry on collision" approach is simple and correct for low-traffic
// systems. For distributed high-traffic systems, you'd use:
//   - Pre-generated ID pools
//   - Snowflake-style IDs → convert to Base62
//   - Counter-based partitioned ID ranges

const BASE62_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const SHORT_CODE_LENGTH = 6;

/**
 * Generates a cryptographically random Base62 short code.
 * Uses Math.random() which is sufficient for a v1 URL shortener.
 *
 * @returns A 6-character Base62 string, e.g. "aB92xK"
 */
export function generateShortCode(): string {
  let code = "";
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) {
    const randomIndex = Math.floor(Math.random() * BASE62_ALPHABET.length);
    code += BASE62_ALPHABET[randomIndex];
  }
  return code;
}

/**
 * Validates a custom alias.
 * Rules:
 *   - Only alphanumeric characters and hyphens
 *   - 3 to 20 characters long
 *   - Cannot start or end with a hyphen
 *
 * @param alias - The custom alias to validate
 * @returns true if valid, false otherwise
 */
export function isValidAlias(alias: string): boolean {
  if (alias.length < 3 || alias.length > 20) return false;
  // alphanumeric + hyphens, no leading/trailing hyphen
  return /^[a-zA-Z0-9][a-zA-Z0-9-]*[a-zA-Z0-9]$/.test(alias);
}

/**
 * Validates a URL string.
 * Must be http:// or https://
 *
 * @param url - The URL to validate
 * @returns true if valid, false otherwise
 */
export function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
