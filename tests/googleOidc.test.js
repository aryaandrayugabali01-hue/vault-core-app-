import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createGoogleOidcTransaction, validateGoogleOidcIdToken } from '../backend/utils/googleOidc.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'vaultcore-google-test-key', alg: 'RS256', use: 'sig' };
const clientId = 'vaultcore-test.apps.googleusercontent.com';
const nonce = 'test-nonce-verified';
const now = 1_800_000_000;

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function makeToken(overrides = {}, signingKey = privateKey) {
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: 'vaultcore-google-test-key' });
  const claims = {
    iss: 'https://accounts.google.com',
    aud: clientId,
    sub: 'google-subject-123456',
    email: 'Customer@Example.com',
    email_verified: true,
    given_name: 'Customer',
    picture: 'https://lh3.googleusercontent.com/example',
    iat: now - 30,
    exp: now + 3600,
    nonce,
    ...overrides
  };
  const payload = encode(claims);
  const signed = header + '.' + payload;
  return signed + '.' + sign('RSA-SHA256', Buffer.from(signed), signingKey).toString('base64url');
}

function fetchKeys() {
  return async () => ({
    ok: true,
    headers: { get: () => 'public, max-age=3600' },
    json: async () => ({ keys: [publicJwk] })
  });
}

test('Google OAuth transaction creates independent state, nonce and S256 PKCE values', () => {
  const first = createGoogleOidcTransaction();
  const second = createGoogleOidcTransaction();
  assert.equal(first.challenge, createHash('sha256').update(first.verifier).digest('base64url'));
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.verifier, second.verifier);
  assert.ok(first.state.length >= 32);
  assert.ok(first.challenge.length >= 32);
});

test('Google ID token is signature- and claim-verified', async () => {
  const result = await validateGoogleOidcIdToken(makeToken(), {
    clientId,
    nonce,
    fetchImpl: fetchKeys(),
    now
  });
  assert.deepEqual(result, {
    sub: 'google-subject-123456',
    email: 'customer@example.com',
    first_name: 'Customer',
    photo_url: 'https://lh3.googleusercontent.com/example'
  });
});

test('Google ID token accepts string-form verified email claim', async () => {
  const result = await validateGoogleOidcIdToken(makeToken({ email_verified: 'true' }), { clientId, nonce, fetchImpl: fetchKeys(), now });
  assert.equal(result.email, 'customer@example.com');
});

test('Google ID token rejects an unverified email', async () => {
  await assert.rejects(
    validateGoogleOidcIdToken(makeToken({ email_verified: false }), { clientId, nonce, fetchImpl: fetchKeys(), now }),
    /GOOGLE_OIDC_EMAIL_NOT_VERIFIED/
  );
});

test('Google ID token rejects an audience mismatch', async () => {
  await assert.rejects(
    validateGoogleOidcIdToken(makeToken({ aud: 'another-client.apps.googleusercontent.com' }), { clientId, nonce, fetchImpl: fetchKeys(), now }),
    /GOOGLE_OIDC_CLAIMS_INVALID/
  );
});

test('Google ID token rejects a nonce mismatch and an expired token', async () => {
  await assert.rejects(
    validateGoogleOidcIdToken(makeToken(), { clientId, nonce: 'wrong-nonce', fetchImpl: fetchKeys(), now }),
    /GOOGLE_OIDC_NONCE_INVALID/
  );
  await assert.rejects(
    validateGoogleOidcIdToken(makeToken({ exp: now - 1 }), { clientId, nonce, fetchImpl: fetchKeys(), now }),
    /GOOGLE_OIDC_TOKEN_EXPIRED/
  );
});
