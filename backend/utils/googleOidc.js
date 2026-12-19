import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let jwksCache = { expiresAt: 0, keys: [] };

export function createGoogleOidcTransaction() {
  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { state, nonce, verifier, challenge };
}

function decodePart(value) {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

function cacheLifetime(response) {
  const control = response.headers?.get?.('cache-control') || '';
  const match = control.match(/max-age=(\d+)/i);
  const seconds = match ? Number(match[1]) : 3600;
  return Math.max(60, Math.min(seconds, 24 * 60 * 60));
}

async function getGoogleSigningKey(kid, fetchImpl) {
  if (Date.now() >= jwksCache.expiresAt || !jwksCache.keys.length) {
    const response = await fetchImpl(GOOGLE_JWKS_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('GOOGLE_OIDC_KEYS_UNAVAILABLE');
    const data = await response.json();
    if (!Array.isArray(data.keys)) throw new Error('GOOGLE_OIDC_KEYS_INVALID');
    jwksCache = { keys: data.keys, expiresAt: Date.now() + cacheLifetime(response) * 1000 };
  }
  let jwk = jwksCache.keys.find((key) => key.kid === kid
    && key.kty === 'RSA'
    && (key.alg === undefined || key.alg === 'RS256')
    && (key.use === undefined || key.use === 'sig'));
  if (!jwk) {
    jwksCache.expiresAt = 0;
    const response = await fetchImpl(GOOGLE_JWKS_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('GOOGLE_OIDC_KEYS_UNAVAILABLE');
    const data = await response.json();
    if (!Array.isArray(data.keys)) throw new Error('GOOGLE_OIDC_KEYS_INVALID');
    jwksCache = { keys: data.keys, expiresAt: Date.now() + cacheLifetime(response) * 1000 };
    jwk = jwksCache.keys.find((key) => key.kid === kid
      && key.kty === 'RSA'
      && (key.alg === undefined || key.alg === 'RS256')
      && (key.use === undefined || key.use === 'sig'));
  }
  if (!jwk) throw new Error('GOOGLE_OIDC_SIGNING_KEY_NOT_FOUND');
  return createPublicKey({ key: jwk, format: 'jwk' });
}

export async function validateGoogleOidcIdToken(
  idToken,
  { clientId, nonce, fetchImpl = fetch, now = Math.floor(Date.now() / 1000) }
) {
  if (typeof idToken !== 'string' || !clientId || !nonce) {
    throw new Error('GOOGLE_OIDC_TOKEN_INVALID');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('GOOGLE_OIDC_TOKEN_INVALID');

  let header;
  let claims;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]);
  } catch {
    throw new Error('GOOGLE_OIDC_TOKEN_INVALID');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('GOOGLE_OIDC_ALGORITHM_INVALID');
  }

  const key = await getGoogleSigningKey(header.kid, fetchImpl);
  const validSignature = verify(
    'RSA-SHA256',
    Buffer.from(parts[0] + '.' + parts[1]),
    key,
    Buffer.from(parts[2], 'base64url')
  );
  if (!validSignature) throw new Error('GOOGLE_OIDC_SIGNATURE_INVALID');

  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)
    || !audience.includes(String(clientId))
    || (audience.length > 1 && claims.azp !== String(clientId))
    || (claims.azp && claims.azp !== String(clientId))) {
    throw new Error('GOOGLE_OIDC_CLAIMS_INVALID');
  }
  if (!Number.isSafeInteger(claims.exp) || claims.exp <= now
    || !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || now - claims.iat > 3600) {
    throw new Error('GOOGLE_OIDC_TOKEN_EXPIRED');
  }
  if (claims.nonce !== nonce) throw new Error('GOOGLE_OIDC_NONCE_INVALID');

  const sub = typeof claims.sub === 'string' ? claims.sub : '';
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!sub || sub.length > 255 || /[^!-~]/.test(sub)) {
    throw new Error('GOOGLE_OIDC_SUBJECT_INVALID');
  }
  if (!email || !(claims.email_verified === true || claims.email_verified === 'true')) {
    throw new Error('GOOGLE_OIDC_EMAIL_NOT_VERIFIED');
  }

  let picture = '';
  if (typeof claims.picture === 'string') {
    try {
      const parsed = new URL(claims.picture);
      if (parsed.protocol === 'https:') picture = parsed.toString();
    } catch {}
  }

  return {
    sub,
    email,
    first_name: typeof claims.given_name === 'string'
      ? claims.given_name
      : (typeof claims.name === 'string' ? claims.name : ''),
    photo_url: picture
  };
}
