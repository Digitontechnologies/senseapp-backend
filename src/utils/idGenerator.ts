import crypto from 'crypto';

/**
 * Generates a readable, unique business code like LD-2026-481290
 */
export function generateBusinessCode(prefix: string): string {
  const year = new Date().getFullYear();
  const random = crypto.randomInt(100000, 999999);
  return `${prefix}-${year}-${random}`;
}

/**
 * Generates an unguessable URL-safe token for public registration and payment proof links.
 */
export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}
