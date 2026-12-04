-- VAULT CORE CR-19: separate official website IDR pricing and dynamic Dipayuk QRIS
-- Telegram Mini App pricing and invoice settlement remain in XTR.
CREATE TABLE IF NOT EXISTS currency_rate_policies (
  source_currency TEXT NOT NULL,
  target_currency TEXT NOT NULL,
  rate NUMERIC(14,4) NOT NULL CHECK (rate > 0),
  effective_at TIMESTAMPTZ NOT NULL,
  source_note TEXT NOT NULL,
  PRIMARY KEY (source_currency, target_currency)
);

INSERT INTO currency_rate_policies
  (source_currency,target_currency,rate,effective_at,source_note)
VALUES
  ('XTR','IDR',375.0000,'2026-12-05T00:00:00+07:00',
   'Fixed consumer-price reference: Indonesia Telegram Stars App Store snapshot, 15 October 2026')
ON CONFLICT (source_currency,target_currency) DO NOTHING;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS sale_price_idr BIGINT;

UPDATE products
SET sale_price_idr = (sale_price_xtr::BIGINT * 375)
WHERE sale_price_idr IS NULL;

ALTER TABLE products
  ALTER COLUMN sale_price_idr SET NOT NULL;

ALTER TABLE products
  DROP CONSTRAINT IF EXISTS products_sale_price_idr_positive;

ALTER TABLE products
  ADD CONSTRAINT products_sale_price_idr_positive CHECK (sale_price_idr > 0);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS total_idr BIGINT,
  ADD COLUMN IF NOT EXISTS payment_provider TEXT NOT NULL DEFAULT 'TELEGRAM_STARS',
  ADD COLUMN IF NOT EXISTS payment_reference TEXT,
  ADD COLUMN IF NOT EXISTS payment_qr_image TEXT,
  ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ;

ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS orders_payment_provider_check;

ALTER TABLE orders
  ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider IN ('TELEGRAM_STARS','DIPAYUK_QRIS'));

ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS orders_total_idr_positive;

ALTER TABLE orders
  ADD CONSTRAINT orders_total_idr_positive CHECK (total_idr IS NULL OR total_idr > 0);

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS unit_sale_idr BIGINT;

ALTER TABLE order_items
  DROP CONSTRAINT IF EXISTS order_items_unit_sale_idr_positive;

ALTER TABLE order_items
  ADD CONSTRAINT order_items_unit_sale_idr_positive CHECK (unit_sale_idr IS NULL OR unit_sale_idr > 0);

ALTER TABLE transactions
  ALTER COLUMN amount_xtr DROP NOT NULL;

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS amount_idr BIGINT;

ALTER TABLE transactions
  DROP CONSTRAINT IF EXISTS transactions_provider_check,
  DROP CONSTRAINT IF EXISTS transactions_currency_check,
  DROP CONSTRAINT IF EXISTS transactions_amount_currency_match,
  DROP CONSTRAINT IF EXISTS transactions_amount_idr_positive;

ALTER TABLE transactions
  ADD CONSTRAINT transactions_provider_check
    CHECK (provider IN ('TELEGRAM_STARS','DIPAYUK_QRIS')),
  ADD CONSTRAINT transactions_currency_check
    CHECK (currency IN ('XTR','IDR')),
  ADD CONSTRAINT transactions_amount_idr_positive
    CHECK (amount_idr IS NULL OR amount_idr > 0),
  ADD CONSTRAINT transactions_amount_currency_match
    CHECK (
      (currency='XTR' AND provider='TELEGRAM_STARS' AND amount_xtr IS NOT NULL AND amount_idr IS NULL)
      OR
      (currency='IDR' AND provider='DIPAYUK_QRIS' AND amount_idr IS NOT NULL AND amount_xtr IS NULL)
    );

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_dipayuk_reference
  ON transactions(provider,provider_payment_charge_id)
  WHERE provider='DIPAYUK_QRIS' AND provider_payment_charge_id IS NOT NULL;

COMMENT ON COLUMN products.sale_price_idr IS
  'Fixed website retail price in IDR. Independent of the Telegram Mini App sale_price_xtr snapshot.';
COMMENT ON COLUMN orders.total_idr IS
  'Website QRIS amount snapshot in IDR, NULL for Telegram Stars orders.';
COMMENT ON COLUMN orders.payment_qr_image IS
  'Dipayuk dynamic QR image URL or data URI and never contains API credentials.';
