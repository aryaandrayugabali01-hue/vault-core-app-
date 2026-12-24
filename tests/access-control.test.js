import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../'+path, import.meta.url), 'utf8');

test('customer order and wallet reads are scoped to the authenticated customer', () => {
  const orders = read('backend/controllers/orderController.js');
  const wallet = read('backend/controllers/walletController.js');
  const payments = read('backend/controllers/websitePaymentController.js');
  const routes = read('backend/routes/websiteOrders.js');

  assert.match(orders, /WHERE o\.customer_id=\$1/);
  assert.match(wallet, /FROM wallet_ledger l[\s\S]*WHERE l\.customer_id=\$1/);
  assert.match(wallet, /FROM wallet_topups WHERE reference=\$1 AND customer_id=\$2/);
  assert.match(payments, /WHERE order_number=\$1 AND customer_id=\$2 AND payment_provider='DIPAYUK_QRIS'/);
  assert.match(payments, /WHERE customer_id=\$1 AND payment_provider='DIPAYUK_QRIS'/);
  assert.match(routes, /router\.get\('\/orders\/mine',getMyOrders\)/);
});

test('website customer routes require a database-backed customer session and Owner routes require active Owner authorization', () => {
  const app = read('backend/app.js');
  const owner = read('backend/middleware/adminAuth.js');
  const customer = read('backend/middleware/customerSession.js');

  assert.match(app, /app\.use\('\/api\/website',\s*apiRateLimit,\s*requireCustomerSession,\s*websiteOrdersRoutes\)/);
  assert.match(app, /app\.use\('\/api\/admin',\s*apiRateLimit,\s*ownerRateLimit,\s*requireOwnerSession,\s*requireOwner,\s*adminRoutes\)/);
  assert.match(app, /app\.use\('\/api\/admin\/v4',\s*apiRateLimit,\s*ownerRateLimit,\s*requireOwnerSession,\s*requireOwner,\s*ownerV4Routes\)/);
  assert.match(owner, /owner_accounts WHERE telegram_user_id=\$1 AND is_active=TRUE/);
  assert.match(customer, /FROM customers WHERE id=\$1 LIMIT 1/);
  assert.match(customer, /if\(!customer\)return res\.status\(401\)/);
});

test('Dipayuk wallet topup settlement verifies provider signature, amount, reference and duplicate ledger entries', () => {
  const payments = read('backend/controllers/websitePaymentController.js');
  const dipayuk = read('backend/services/dipayukService.js');
  const wallet = read('backend/services/walletService.js');
  const migration = read('database/migrations/037_wallet_balance_and_topups.sql');

  assert.match(payments, /verifyDipayukSignature\(req\.rawBody,signature\)/);
  assert.match(payments, /safe\.ref\.startsWith\('VCW-'\)/);
  assert.match(dipayuk, /createHmac\('sha256',key\)/);
  assert.match(wallet, /Number\(topup\.amount_idr\) !== Number\(amount\)/);
  assert.match(wallet, /ON CONFLICT DO NOTHING/);
  assert.match(wallet, /WALLET_TOPUP_LEDGER_CONFLICT/);
  assert.match(migration, /payment_reference TEXT NULL UNIQUE/);
  assert.match(migration, /wallet_ledger_topup_once/);
});
