import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';

// Legacy-only codec: Cloudflare Workers caps PBKDF2 at 100,000 iterations.
// New customer password and recovery-code hashes use PostgreSQL pgcrypto bcrypt.
export const PASSWORD_HASH_ITERATIONS = 100000;
const SUPPORTED_ITERATIONS = new Set([PASSWORD_HASH_ITERATIONS]);
const KEY_LENGTH_BYTES = 64;
const DIGEST = 'sha256';

function derivePasswordKey(password, salt, iterations) {
  return new Promise((resolve, reject) => {
    pbkdf2(password, salt, iterations, KEY_LENGTH_BYTES, DIGEST, (error, derivedKey) => {
      if (error) return reject(error);
      return resolve(derivedKey);
    });
  });
}

export async function hashPassword(password) {
  if (typeof password !== 'string') throw new TypeError('PASSWORD_MUST_BE_STRING');
  const salt = randomBytes(16);
  const key = await derivePasswordKey(password, salt, PASSWORD_HASH_ITERATIONS);
  return 'pbkdf2$' + PASSWORD_HASH_ITERATIONS + '$' + salt.toString('base64url') + '$' + key.toString('base64url');
}

export async function verifyPassword(password, encoded) {
  try {
    if (typeof password !== 'string') return false;
    const [kind, iterationText, saltText, hashText] = String(encoded || '').split('$');
    const iterations = Number(iterationText);
    if (kind !== 'pbkdf2' || !SUPPORTED_ITERATIONS.has(iterations)) return false;

    const salt = Buffer.from(saltText || '', 'base64url');
    const expected = Buffer.from(hashText || '', 'base64url');
    if (salt.length !== 16 || expected.length !== KEY_LENGTH_BYTES) return false;

    const actual = await derivePasswordKey(password, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
