import { pool } from '../db/pool.js';
import { settleDipayukWalletTopup } from './walletController.js';
import { deliverPaidOrder } from '../services/deliveryService.js';
import { releaseExpiredPendingOrders } from '../services/reservationService.js';
import {
  getDipayukInvoiceStatus,
  sanitizeDipayukWebhook,
  verifyDipayukSignature
} from '../services/dipayukService.js';

function isPaidStatus(status) {
  return ['paid','success','successful','settled'].includes(String(status || '').toLowerCase());
}

async function settleDipayukPayment({ id, ref, amount, raw }) {
  const client = await pool.connect();
  let orderNumber = String(ref || '');
  let alreadyProcessed = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT o.id,o.order_number,o.status,o.total_idr,o.payment_reference,o.payment_provider
       FROM orders o
       WHERE o.order_number=$1
       FOR UPDATE`,
      [orderNumber]
    );
    const order = rows[0];
    if (!order || order.payment_provider !== 'DIPAYUK_QRIS'
        || !order.payment_reference || String(order.payment_reference) !== String(id)
        || Number(order.total_idr) !== Number(amount)) {
      throw new Error('DIPAYUK_PAYMENT_DOES_NOT_MATCH_ORDER');
    }
    if (!['PENDING_PAYMENT','PAID','FULFILLING','FULFILLED','CANCELLED','REFUND_PENDING'].includes(order.status)) {
      throw new Error('DIPAYUK_ORDER_NOT_PAYABLE');
    }
    const { rows: transactionRows } = await client.query(
      `INSERT INTO transactions
        (order_id,provider,currency,amount_idr,provider_payment_charge_id,status,raw_update,paid_at)
       VALUES ($1,'DIPAYUK_QRIS','IDR',$2,$3,'PAID',$4::jsonb,NOW())
       ON CONFLICT (provider,provider_payment_charge_id)
         WHERE provider='DIPAYUK_QRIS' AND provider_payment_charge_id IS NOT NULL
       DO UPDATE SET status=CASE WHEN transactions.status='REFUND_PENDING' THEN 'REFUND_PENDING' ELSE 'PAID' END,
         amount_idr=EXCLUDED.amount_idr,
         raw_update=EXCLUDED.raw_update,paid_at=COALESCE(transactions.paid_at,NOW())
       WHERE transactions.order_id=EXCLUDED.order_id
         AND transactions.amount_idr=EXCLUDED.amount_idr
         AND transactions.currency='IDR'
         AND transactions.provider='DIPAYUK_QRIS'
         AND transactions.status IN ('PENDING','PAID','REFUND_PENDING')
       RETURNING id,status`,
      [order.id,Number(amount),String(id),JSON.stringify(raw)]
    );
    if (!transactionRows[0]) {
      throw new Error('DIPAYUK_PAYMENT_REFERENCE_CONFLICT');
    }
    let refundRequired = ['CANCELLED','REFUND_PENDING'].includes(order.status);
    if (order.status === 'PENDING_PAYMENT') {
      const { rowCount } = await client.query(
        `UPDATE orders
         SET status='PAID',paid_at=NOW()
         WHERE id=$1 AND status='PENDING_PAYMENT'`,
        [order.id]
      );
      if (rowCount !== 1) {
        throw new Error('DIPAYUK_ORDER_SETTLEMENT_CONFLICT');
      }
      await client.query(
        `UPDATE order_items SET fulfillment_deadline_at=CASE
           WHEN is_account_snapshot AND availability_mode_snapshot='INDENT'
                AND indent_deadline_days_snapshot>0
             THEN (SELECT paid_at FROM orders WHERE id=$1)+(indent_deadline_days_snapshot*INTERVAL '1 day')
           WHEN is_account_snapshot AND availability_mode_snapshot='READY'
             THEN (SELECT paid_at FROM orders WHERE id=$1)+INTERVAL '1 hour'
           ELSE NULL END
         WHERE order_id=$1`,
        [order.id]
      );
    } else if (order.status === 'CANCELLED') {
      const { rowCount } = await client.query(
        `UPDATE orders SET status='REFUND_PENDING',paid_at=COALESCE(paid_at,NOW())
         WHERE id=$1 AND status='CANCELLED'`,
        [order.id]
      );
      if (rowCount !== 1) throw new Error('DIPAYUK_LATE_PAYMENT_RECONCILIATION_CONFLICT');
      await client.query(
        `UPDATE transactions SET status='REFUND_PENDING' WHERE id=$1 AND status='PAID'`,
        [transactionRows[0].id]
      );
      refundRequired = true;
    } else {
      alreadyProcessed = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const delivery = refundRequired
    ? { refundRequired:true, delivered:0 }
    : await deliverPaidOrder(orderNumber);
  return { alreadyProcessed, orderNumber, delivery, refundRequired };
}

export async function getWebsiteDipayukStatus(req,res) {
  try {
    const { rows } = await pool.query(
      `SELECT id,order_number,status,total_idr,payment_reference,payment_qr_image,payment_expires_at
       FROM orders
       WHERE order_number=$1 AND customer_id=$2 AND payment_provider='DIPAYUK_QRIS'`,
      [String(req.params.orderNumber),req.customer.id]
    );
    const order = rows[0];
    if (!order) return res.status(404).json({ error:'ORDER_NOT_FOUND' });
    if (['PAID','FULFILLING'].includes(order.status)) {
      await deliverPaidOrder(order.order_number);
      return res.json({ orderNumber:order.order_number,status:order.status,totalIdr:Number(order.total_idr),paid:true });
    }
    if (['FULFILLED','REFUND_PENDING','REFUNDED'].includes(order.status)) {
      return res.json({
        orderNumber:order.order_number,status:order.status,totalIdr:Number(order.total_idr),
        paid:true,refundPending:order.status==='REFUND_PENDING',refunded:order.status==='REFUNDED'
      });
    }
    if (!['PENDING_PAYMENT','CANCELLED'].includes(order.status)) {
      return res.json({ orderNumber:order.order_number,status:order.status,totalIdr:Number(order.total_idr),paid:false });
    }
    if (!order.payment_reference) return res.status(409).json({ error:'PAYMENT_REFERENCE_NOT_READY' });
    const provider = await getDipayukInvoiceStatus(order.payment_reference);
    if (provider.ref && provider.ref !== order.order_number) throw new Error('DIPAYUK_REFERENCE_MISMATCH');
    if (isPaidStatus(provider.status)) {
      if (provider.amount === null || provider.amount !== Number(order.total_idr)) {
        throw new Error('DIPAYUK_SETTLEMENT_AMOUNT_UNVERIFIED');
      }
      const settlement = await settleDipayukPayment({
        id:provider.id,
        ref:order.order_number,
        amount:Number(order.total_idr),
        raw:provider.raw
      });
      return res.json({
        orderNumber:order.order_number,
        status:settlement.refundRequired?'REFUND_PENDING':'PAID',
        totalIdr:Number(order.total_idr),paid:true,refundPending:Boolean(settlement.refundRequired)
      });
    }
    await releaseExpiredPendingOrders();
    const { rows:latestRows } = await pool.query(
      `SELECT status FROM orders WHERE id=$1 AND customer_id=$2`,
      [order.id,req.customer.id]
    );
    const currentStatus=latestRows[0]?.status || order.status;
    return res.json({
      orderNumber:order.order_number,
      status:currentStatus==='PENDING_PAYMENT'?(provider.status||currentStatus):currentStatus,
      totalIdr:Number(order.total_idr),
      paymentQrImage:currentStatus==='PENDING_PAYMENT'?order.payment_qr_image:null,
      expiresAt:order.payment_expires_at,
      paid:false
    });
  } catch (error) {
    console.error('[dipayuk-status]',error.message);
    return res.status(502).json({ error:'PAYMENT_STATUS_UNAVAILABLE',message:'Status pembayaran belum dapat diperiksa. Silakan coba kembali.' });
  }
}

export async function getPendingWebsiteDipayukOrder(req,res) {
  try {
    await releaseExpiredPendingOrders();
    const values=[req.customer.id];
    const orderFilter=req.query?.orderNumber ? 'AND order_number=$2' : '';
    if (orderFilter) values.push(String(req.query.orderNumber));
    const { rows } = await pool.query(
      `SELECT order_number,total_idr,payment_reference,payment_qr_image,payment_expires_at
       FROM orders
       WHERE customer_id=$1 AND payment_provider='DIPAYUK_QRIS'
         AND status='PENDING_PAYMENT' AND payment_reference IS NOT NULL
         AND payment_qr_image IS NOT NULL
         AND (payment_expires_at IS NULL OR payment_expires_at>NOW())
         ${orderFilter}
       ORDER BY created_at DESC LIMIT 1`,
      values
    );
    const order=rows[0];
    return res.json({payment:order?{
      orderNumber:order.order_number,totalIdr:Number(order.total_idr),
      paymentReference:order.payment_reference,qrisImage:order.payment_qr_image,
      expiresAt:order.payment_expires_at
    }:null});
  } catch (error) {
    console.error('[dipayuk-pending-order]',error.message);
    return res.status(503).json({error:'PENDING_PAYMENT_UNAVAILABLE',message:'Tagihan QRIS tertunda belum dapat dipulihkan.'});
  }
}

export async function receiveDipayukWebhook(req,res) {
  try {
    const signature = req.get('x-dipay-signature');
    if (!verifyDipayukSignature(req.rawBody,signature)) return res.sendStatus(401);
    const safe = sanitizeDipayukWebhook(req.body || {});
    if (safe.event !== 'invoice.paid' || !isPaidStatus(safe.status)) return res.sendStatus(200);
    if (!safe.id || !safe.ref || !Number.isSafeInteger(safe.amount) || safe.amount < 1) {
      return res.status(400).json({ error:'INVALID_DIPAYUK_EVENT' });
    }
    if(safe.ref.startsWith('VCW-')){
      await settleDipayukWalletTopup({id:safe.id,ref:safe.ref,amount:safe.amount,raw:safe});
    }else{
      await settleDipayukPayment({id:safe.id,ref:safe.ref,amount:safe.amount,raw:safe});
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error('[dipayuk-webhook]',error.message);
    return res.sendStatus(500);
  }
}
