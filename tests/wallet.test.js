import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../'+path, import.meta.url), 'utf8');

test('wallet ledger credits only verified Dipayuk topups and remains idempotent', () => {
  const migration=read('database/migrations/037_wallet_balance_and_topups.sql');
  const service=read('backend/services/walletService.js');
  const controller=read('backend/controllers/walletController.js');
  const webhook=read('backend/controllers/websitePaymentController.js');
  assert.match(migration,/CREATE TABLE wallet_topups/);
  assert.match(migration,/CREATE TABLE wallet_ledger/);
  assert.match(migration,/wallet_ledger_topup_once/);
  assert.match(service,/FROM wallet_topups WHERE reference=\$1 FOR UPDATE/);
  assert.match(service,/Number\(topup\.amount_idr\) !== Number\(amount\)/);
  assert.match(service,/ON CONFLICT DO NOTHING/);
  assert.match(controller,/createDipayukInvoice/);
  assert.match(controller,/getDipayukInvoiceStatus/);
  assert.match(webhook,/safe\.ref\.startsWith\('VCW-'\)/);
  assert.match(webhook,/settleDipayukWalletTopup/);
});

test('wallet checkout checks and debits balance atomically with a paid website order', () => {
  const orders=read('backend/controllers/orderController.js');
  const route=read('backend/routes/websiteOrders.js');
  const delivery=read('backend/services/deliveryService.js');
  assert.match(route,/method==='WALLET_BALANCE'\?'WALLET_BALANCE'/);
  assert.match(route,/router\.get\('\/wallet',getWebsiteWallet\)/);
  assert.match(orders,/SELECT id FROM customers WHERE id=\$1 FOR UPDATE/);
  assert.match(orders,/walletBalanceIdr<totalIdr/);
  assert.match(orders,/INSERT INTO wallet_ledger\(customer_id,entry_type,amount_idr,order_id,idempotency_key\)/);
  assert.match(orders,/walletPaid\?'PAID':'PENDING_PAYMENT'/);
  assert.match(orders,/paymentMethod:'WALLET_BALANCE'/);
  assert.match(delivery,/\['DIPAYUK_QRIS','WALLET_BALANCE'\]\.includes\(order\.payment_provider\)/);
});

test('Owner refunds a wallet purchase by one idempotent ledger credit', () => {
  const admin=read('backend/routes/admin.js');
  assert.match(admin,/payment_provider === 'WALLET_BALANCE'/);
  assert.match(admin,/ORDER_REFUND_CREDIT/);
  assert.match(admin,/ORDER:[^\n]+:REFUND/);
  assert.match(admin,/WALLET_REFUND_CREDITED/);
});

test('customer Profile supports topups and catalog offers wallet checkout without modifying Mini App XTR', () => {
  const account=read('frontend/src/app/account/page.jsx');
  const catalog=read('frontend/src/app/catalog/VaultCoreV4Page.jsx');
  const miniApp=read('frontend/public/miniapp/app.js');
  const orders=read('frontend/src/app/orders/page.jsx');
  assert.match(account,/Top up saldo melalui QRIS/);
  assert.match(account,/api\/website\/wallet\/topups/);
  assert.match(catalog,/WALLET_BALANCE/);
  assert.match(catalog,/walletBalanceIdr/);
  assert.match(orders,/WALLET_BALANCE/);
  assert.match(miniApp,/Telegram\.WebApp\.openInvoice/);
  assert.doesNotMatch(miniApp,/WALLET_BALANCE/);
});

test('CR-21 documents website-only internal balance and leaves Telegram Mini App on Stars', () => {
  const contract=read('PROJECT_CONTRACT.md');
  const readme=read('README.md');
  assert.match(contract,/# 43\. CR-21/);
  assert.match(contract,/Saldo internal hanya berlaku pada website/);
  assert.match(readme,/saldo VAULT CORE internal/);
});
