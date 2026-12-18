import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalog = readFileSync(
  new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url),
  'utf8'
);

test('a pending QRIS invoice can be minimized and resumed without clearing payment state', () => {
  assert.match(catalog, /const \[qrisPaymentOpen,setQrisPaymentOpen\] = useState\(false\)/);
  assert.match(catalog, /setQrisPayment\(restored\);\s*setQrisPaymentOpen\(true\);/);
  assert.match(catalog, /\{qrisPayment && !qrisPaymentOpen && \(/);
  assert.match(catalog, /Lanjutkan pembayaran/);
  assert.match(catalog, /\{qrisPayment && qrisPaymentOpen && <div className="vc4-overlay">/);

  const modal = catalog.match(/\{qrisPayment && qrisPaymentOpen && <div className="vc4-overlay">([\s\S]*?)\n      \}\}/);
  assert.ok(modal, 'the QRIS payment dialog should be rendered only while open');
  assert.match(modal[1], /setQrisPaymentOpen\(false\)/);
  assert.doesNotMatch(modal[1], /setQrisPayment\(null\)/);
  assert.doesNotMatch(modal[1], /onClick=\{\(\)=>setQrisPayment\(null\)\}/);
});

test('a verified or expired QRIS invoice closes the dialog and clears its local state', () => {
  assert.match(catalog, /if\(data\.paid\)\{\s*setQrisPayment\(null\);\s*setQrisPaymentOpen\(false\);/);
  assert.match(catalog, /data\.status==='CANCELLED'\)\{\s*setQrisPayment\(null\);\s*setQrisPaymentOpen\(false\);/);
});
