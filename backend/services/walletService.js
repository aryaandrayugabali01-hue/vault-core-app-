import { pool } from '../db/pool.js';

export async function getWalletBalance(db, customerId) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(
       CASE
         WHEN entry_type IN ('TOPUP_CREDIT','ORDER_REFUND_CREDIT') THEN amount_idr
         WHEN entry_type='PURCHASE_DEBIT' THEN -amount_idr
         ELSE 0
       END
     ),0)::bigint AS balance_idr
     FROM wallet_ledger WHERE customer_id=$1`,
    [String(customerId)]
  );
  const balance = Number(rows[0]?.balance_idr ?? 0);
  if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('WALLET_BALANCE_INVALID');
  return balance;
}

export async function settleDipayukWalletTopup({ id, ref, amount, raw }) {
  const client = await pool.connect();
  let alreadyProcessed = false;
  let customerId;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id,reference,customer_id,amount_idr,status,payment_reference
       FROM wallet_topups WHERE reference=$1 FOR UPDATE`,
      [String(ref)]
    );
    const topup = rows[0];
    if (!topup || !['PENDING','EXPIRED','PAID'].includes(topup.status)
      || !Number.isSafeInteger(Number(amount)) || Number(topup.amount_idr) !== Number(amount)) {
      throw new Error('DIPAYUK_WALLET_TOPUP_DOES_NOT_MATCH');
    }
    if (topup.payment_reference && String(topup.payment_reference) !== String(id)) {
      throw new Error('DIPAYUK_WALLET_TOPUP_REFERENCE_CONFLICT');
    }
    if (!id || !ref) throw new Error('DIPAYUK_WALLET_TOPUP_ID_REQUIRED');
    customerId = String(topup.customer_id);
    const { rows: customerRows } = await client.query(
      'SELECT id FROM customers WHERE id=$1 FOR UPDATE',
      [customerId]
    );
    if (!customerRows[0]) throw new Error('WALLET_CUSTOMER_NOT_FOUND');

    const { rows: ledgerRows } = await client.query(
      `INSERT INTO wallet_ledger
        (customer_id,entry_type,amount_idr,wallet_topup_id,idempotency_key)
       VALUES ($1,'TOPUP_CREDIT',$2,$3,$4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [customerId,Number(topup.amount_idr),String(topup.id),'TOPUP:'+String(topup.reference)]
    );
    if (!ledgerRows[0]) {
      const { rows: existing } = await client.query(
        `SELECT customer_id,amount_idr,entry_type
         FROM wallet_ledger WHERE wallet_topup_id=$1 LIMIT 1`,
        [String(topup.id)]
      );
      if (!existing[0] || String(existing[0].customer_id) !== customerId
        || Number(existing[0].amount_idr) !== Number(topup.amount_idr)
        || existing[0].entry_type !== 'TOPUP_CREDIT') {
        throw new Error('WALLET_TOPUP_LEDGER_CONFLICT');
      }
      alreadyProcessed = true;
    }

    await client.query(
      `UPDATE wallet_topups
       SET status='PAID',payment_reference=$2,paid_at=COALESCE(paid_at,NOW()),
           provider_update=$3::jsonb,updated_at=NOW()
       WHERE id=$1`,
      [String(topup.id),String(id),JSON.stringify(raw || {})]
    );
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
  const balanceIdr = await getWalletBalance(pool,customerId);
  return { alreadyProcessed,reference:String(ref),customerId,amountIdr:Number(amount),balanceIdr };
}
