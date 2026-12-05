import { pool } from '../db/pool.js';
import { verifyPassword as verifyLegacyPassword } from './passwordHash.js';

const BCRYPT_COST = 12;
const HASH_SQL = "SELECT crypt(encode(digest('VAULT_CORE_PASSWORD_V1:' || $1::text, 'sha256'), 'hex'), gen_salt('bf', $2::integer)) AS encoded";
const VERIFY_SQL = "SELECT crypt(encode(digest('VAULT_CORE_PASSWORD_V1:' || $1::text, 'sha256'), 'hex'), $2::text) = $2::text AS valid";
const BCRYPT_HASH_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function createCustomerPasswordService(query) {
  if (typeof query !== 'function') throw new TypeError('CUSTOMER_PASSWORD_QUERY_REQUIRED');

  return {
    async hash(value) {
      if (typeof value !== 'string' || !value.length) throw new TypeError('CUSTOMER_PASSWORD_MUST_BE_STRING');
      const { rows } = await query(HASH_SQL, [value, BCRYPT_COST]);
      const encoded = rows?.[0]?.encoded;
      if (typeof encoded !== 'string' || !BCRYPT_HASH_PATTERN.test(encoded)) {
        throw new Error('CUSTOMER_PASSWORD_HASH_FAILED');
      }
      return encoded;
    },

    async verify(value, encoded) {
      if (typeof value !== 'string' || typeof encoded !== 'string' || !encoded) return false;
      if (BCRYPT_HASH_PATTERN.test(encoded)) {
        const { rows } = await query(VERIFY_SQL, [value, encoded]);
        return rows?.[0]?.valid === true;
      }
      return verifyLegacyPassword(value, encoded);
    }
  };
}

const databasePasswordService = createCustomerPasswordService((...args) => pool.query(...args));

export const hashCustomerSecret = databasePasswordService.hash;
export const verifyCustomerSecret = databasePasswordService.verify;
