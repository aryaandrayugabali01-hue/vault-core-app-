import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { createDipayukInvoice, getDipayukInvoiceStatus } from '../services/dipayukService.js';
import { getWalletBalance, settleDipayukWalletTopup } from '../services/walletService.js';

const CALLBACK_URL = process.env.DIPAYUK_CALLBACK_URL
  || 'https://api.vaultcore.biz.id/api/payments/dipayuk/webhook';

function isPaidStatus(status) {
  return ['paid','success','successful','settled'].includes(String(status || '').toLowerCase());
}
function isFailedStatus(status) {
  return ['failed','failure','error','rejected','expired','cancelled','canceled'].includes(String(status || '').toLowerCase());
}
function topupDto(row) {
  return row ? {
    reference:row.reference,
    amountIdr:Number(row.amount_idr),
    status:row.status,
    paymentReference:row.payment_reference || null,
    qrisImage:row.payment_qr_image || null,
    expiresAt:row.payment_expires_at || null,
    createdAt:row.created_at
  } : null;
}

export async function getWebsiteWallet(req,res) {
  try {
    const customerId=String(req.customer.id);
    const [balanceIdr,entries,pending]=await Promise.all([
      getWalletBalance(pool,customerId),
      pool.query(
        `SELECT l.entry_type,l.amount_idr,l.created_at,
                COALESCE(o.order_number,t.reference) AS reference
         FROM wallet_ledger l
         LEFT JOIN orders o ON o.id=l.order_id
         LEFT JOIN wallet_topups t ON t.id=l.wallet_topup_id
         WHERE l.customer_id=$1 ORDER BY l.created_at DESC,l.id DESC LIMIT 20`,
        [customerId]
      ),
      pool.query(
        `SELECT reference,amount_idr,status,payment_reference,payment_qr_image,payment_expires_at,created_at
         FROM wallet_topups
         WHERE customer_id=$1 AND status IN ('PENDING','EXPIRED')
         ORDER BY created_at DESC LIMIT 1`,
        [customerId]
      )
    ]);
    return res.json({
      balanceIdr,
      entries:entries.rows.map(row=>({
        type:row.entry_type,amountIdr:Number(row.amount_idr),
        reference:row.reference || '',createdAt:row.created_at
      })),
      pendingTopup:topupDto(pending.rows[0])
    });
  } catch(error) {
    console.error('[website-wallet-summary]',error.message);
    return res.status(503).json({error:'WALLET_UNAVAILABLE',message:'Saldo belum dapat dimuat. Silakan coba kembali.'});
  }
}

export async function createWebsiteWalletTopup(req,res) {
  const amountIdr=Number(req.body?.amountIdr);
  if(!Number.isSafeInteger(amountIdr)||amountIdr<1) {
    return res.status(400).json({error:'INVALID_TOPUP_AMOUNT',message:'Masukkan nominal top up dalam Rupiah berupa bilangan bulat positif.'});
  }
  const customerId=String(req.customer.id);
  try {
    await pool.query(
      `UPDATE wallet_topups SET status='EXPIRED',updated_at=NOW()
       WHERE customer_id=$1 AND status='PENDING'
         AND payment_expires_at IS NOT NULL AND payment_expires_at<=NOW()`,
      [customerId]
    );
    const reference='VCW-'+Date.now().toString(36).toUpperCase()+'-'+crypto.randomBytes(4).toString('hex').toUpperCase();
    let inserted;
    try {
      const {rows}=await pool.query(
        `INSERT INTO wallet_topups(reference,customer_id,amount_idr,status)
         VALUES($1,$2,$3,'PENDING')
         RETURNING id,reference,amount_idr,status,created_at`,
        [reference,customerId,amountIdr]
      );
      inserted=rows[0];
    } catch(error) {
      if(error.code==='23505') {
        const {rows}=await pool.query(
          `SELECT reference,amount_idr,status,payment_reference,payment_qr_image,payment_expires_at,created_at
           FROM wallet_topups WHERE customer_id=$1 AND status='PENDING'
           ORDER BY created_at DESC LIMIT 1`,
          [customerId]
        );
        if(rows[0]) return res.status(409).json({
          error:'TOPUP_ALREADY_PENDING',
          message:'Selesaikan atau periksa tagihan top up yang masih aktif terlebih dahulu.',
          topup:topupDto(rows[0])
        });
      }
      throw error;
    }

    try {
      const payment=await createDipayukInvoice({
        amount:amountIdr,ref:reference,note:'Top up saldo VAULT CORE '+reference,
        callbackUrl:CALLBACK_URL
      });
      await pool.query(
        `UPDATE wallet_topups
         SET payment_reference=$2,payment_qr_image=$3,payment_expires_at=$4,
             provider_update=$5::jsonb,updated_at=NOW()
         WHERE id=$1 AND status IN ('PENDING','PAID','EXPIRED')`,
        [inserted.id,payment.id,payment.qrImage,payment.expiresAt,JSON.stringify(payment.raw)]
      );
      const {rows}=await pool.query(
        `SELECT reference,amount_idr,status,payment_reference,payment_qr_image,payment_expires_at,created_at
         FROM wallet_topups WHERE id=$1`,
        [inserted.id]
      );
      return res.status(201).json({topup:topupDto(rows[0])});
    } catch(error) {
      await pool.query(
        `UPDATE wallet_topups SET status='FAILED',updated_at=NOW()
         WHERE id=$1 AND status='PENDING' AND payment_reference IS NULL`,
        [inserted.id]
      );
      console.error('[wallet-topup-invoice-create]',String(error.code||error.message||'DIPAYUK_FAILED').slice(0,180));
      return res.status(502).json({error:'TOPUP_INVOICE_CREATE_FAILED',message:'Tagihan QRIS top up belum dapat dibuat. Silakan coba kembali.'});
    }
  } catch(error) {
    console.error('[wallet-topup-create]',error.message);
    return res.status(503).json({error:'TOPUP_UNAVAILABLE',message:'Top up belum dapat diproses. Silakan coba kembali.'});
  }
}

export async function getWebsiteWalletTopupStatus(req,res) {
  const reference=String(req.params.reference || '');
  try {
    const {rows}=await pool.query(
      `SELECT id,reference,customer_id,amount_idr,status,payment_reference,payment_qr_image,payment_expires_at,created_at
       FROM wallet_topups WHERE reference=$1 AND customer_id=$2 LIMIT 1`,
      [reference,String(req.customer.id)]
    );
    let topup=rows[0];
    if(!topup) return res.status(404).json({error:'TOPUP_NOT_FOUND'});
    if(['PENDING','EXPIRED'].includes(topup.status)&&topup.payment_reference) {
      const provider=await getDipayukInvoiceStatus(topup.payment_reference);
      if(provider.ref&&provider.ref!==topup.reference) throw new Error('DIPAYUK_WALLET_TOPUP_REFERENCE_MISMATCH');
      if(provider.id&&String(provider.id)!==String(topup.payment_reference)) throw new Error('DIPAYUK_WALLET_TOPUP_ID_MISMATCH');
      if(isPaidStatus(provider.status)) {
        if(provider.amount===null||provider.amount!==Number(topup.amount_idr)) {
          throw new Error('DIPAYUK_WALLET_TOPUP_AMOUNT_UNVERIFIED');
        }
        await settleDipayukWalletTopup({
          id:provider.id,ref:topup.reference,amount:Number(topup.amount_idr),raw:provider.raw
        });
      } else if(isFailedStatus(provider.status)) {
        await pool.query(
          `UPDATE wallet_topups SET status='EXPIRED',provider_update=$2::jsonb,updated_at=NOW()
           WHERE id=$1 AND status IN ('PENDING','EXPIRED')`,
          [topup.id,JSON.stringify(provider.raw || {})]
        );
      }
      const refreshed=await pool.query(
        `SELECT reference,amount_idr,status,payment_reference,payment_qr_image,payment_expires_at,created_at
         FROM wallet_topups WHERE id=$1`,
        [topup.id]
      );
      topup=refreshed.rows[0];
    }
    const balanceIdr=await getWalletBalance(pool,req.customer.id);
    return res.json({topup:topupDto(topup),balanceIdr,paid:topup.status==='PAID'});
  } catch(error) {
    console.error('[wallet-topup-status]',error.message);
    return res.status(502).json({error:'TOPUP_STATUS_UNAVAILABLE',message:'Status top up belum dapat diverifikasi. Saldo hanya bertambah setelah verifikasi Dipayuk.'});
  }
}

export { settleDipayukWalletTopup };
