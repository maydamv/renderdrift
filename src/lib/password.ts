import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const ALGO = 'scrypt';
const KEY_LEN = 64;
const SALT_LEN = 16;

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_LEN).toString('hex');
  const derived = scryptSync(password, salt, KEY_LEN).toString('hex');
  return `${ALGO}:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== ALGO) return false;
  const [, salt, expectedHex] = parts;
  const expected = Buffer.from(expectedHex, 'hex');
  let candidate: Buffer;
  try {
    candidate = scryptSync(password, salt, expected.length);
  } catch {
    return false;
  }
  if (expected.length !== candidate.length) return false;
  return timingSafeEqual(expected, candidate);
}

export function generateToken(): string {
  return randomBytes(32).toString('hex');
}
