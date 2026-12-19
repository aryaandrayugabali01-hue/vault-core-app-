-- CR-21: internal IDR wallet funded only by verified Dipayuk QRIS.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_provider_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_payment_provider_check
  CHECK (payment_provider = ANY (ARRAY['TELEGRAM_STARS'::text,'DIPAYUK_QRIS'::text,'WALLET_BALANCE'::text]));

CREATE TABLE wallet_topups (
  id BIGSERIAL PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  amount_idr BIGINT NOT NULL CHECK (amount_idr > 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status = ANY (ARRAY['PENDING'::text,'PAID'::text,'EXPIRED'::text,'FAILED'::text,'REFUND_PENDING'::text,'REFUNDED'::text])),
  payment_provider TEXT NOT NULL DEFAULT 'DIPAYUK_QRIS'
    CHECK (payment_provider = 'DIPAYUK_QRIS'::text),
  payment_reference TEXT NULL UNIQUE,
  payment_qr_image TEXT NULL,
  payment_expires_at TIMESTAMPTZ NULL,
  provider_update JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ NULL,
  CONSTRAINT wallet_topups_paid_requires_provider_reference
    CHECK (status <> 'PAID' OR (payment_reference IS NOT NULL AND paid_at IS NOT NULL))
);

CREATE UNIQUE INDEX wallet_topups_one_pending_per_customer
  ON wallet_topups(customer_id) WHERE status='PENDING';
CREATE INDEX idx_wallet_topups_customer_created
  ON wallet_topups(customer_id,created_at DESC);

CREATE TABLE wallet_ledger (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL
    CHECK (entry_type = ANY (ARRAY['TOPUP_CREDIT'::text,'PURCHASE_DEBIT'::text,'ORDER_REFUND_CREDIT'::text])),
  amount_idr BIGINT NOT NULL CHECK (amount_idr > 0),
  wallet_topup_id BIGINT NULL REFERENCES wallet_topups(id) ON DELETE RESTRICT,
  order_id BIGINT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT wallet_ledger_source_matches_type CHECK (
    (entry_type='TOPUP_CREDIT' AND wallet_topup_id IS NOT NULL AND order_id IS NULL)
    OR
    (entry_type IN ('PURCHASE_DEBIT','ORDER_REFUND_CREDIT') AND wallet_topup_id IS NULL AND order_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX wallet_ledger_topup_once
  ON wallet_ledger(wallet_topup_id) WHERE wallet_topup_id IS NOT NULL;
CREATE UNIQUE INDEX wallet_ledger_order_entry_once
  ON wallet_ledger(order_id,entry_type) WHERE order_id IS NOT NULL;
CREATE INDEX idx_wallet_ledger_customer_created
  ON wallet_ledger(customer_id,created_at DESC);
