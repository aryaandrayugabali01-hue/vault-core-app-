import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { sendStarsInvoice } from '../services/telegramApi.js';
import { createDipayukInvoice } from '../services/dipayukService.js';
import { isEligibleCheckoutProduct } from '../services/catalogService.js';
import { normalizeCartItems } from '../services/cartService.js';
import { releaseExpiredPendingOrders } from '../services/reservationService.js';
import { getWalletBalance } from '../services/walletService.js';
import { deliverPaidOrder } from '../services/deliveryService.js';
import { expireExpiredProductRightsReviews } from '../services/rightsReviewService.js';

export async function createOrder(req, res, { testMode = false, paymentMode = 'TELEGRAM_STARS' } = {}) {
  if (!['TELEGRAM_STARS','DIPAYUK_QRIS','WALLET_BALANCE'].includes(paymentMode) || (testMode && paymentMode !== 'TELEGRAM_STARS')) {
    return res.status(400).json({ error:'INVALID_PAYMENT_CHANNEL' });
  }
  const normalized = normalizeCartItems(req.body ?? {}, { testMode });
  if (!normalized.ok) return res.status(400).json({ error:normalized.error });
  const cartItems = normalized.value.items;

  try {
    await expireExpiredProductRightsReviews(pool);
  } catch (error) {
    console.error('[checkout-rights-review-check]',error.message);
    return res.status(503).json({error:'RIGHTS_REVIEW_CHECK_UNAVAILABLE',message:'Pemeriksaan kelayakan produk belum tersedia. Silakan coba kembali.'});
  }

  const client = await pool.connect();
  let order;
  let totalIdr = 0;
  try {
    await client.query('BEGIN');
    await releaseExpiredPendingOrders(client);

    const ids = cartItems.map((item) => item.productId);
    const { rows: products } = await client.query(
      `SELECT p.*,mc.slug AS marketplace_category_slug,CASE WHEN p.variant_id IS NULL THEN 'Produk Lainnya' ELSE v.kategori_produk END AS variant_category,
              rr.id AS rights_review_id,rr.review_status AS rights_review_status,
              rr.owner_attested AS rights_review_owner_attested,rr.valid_until AS rights_review_valid_until,
              rr.chain_of_title AS rights_review_chain_of_title,rr.transfer_method AS rights_review_transfer_method,
              rr.region AS rights_review_region
       FROM products p
       LEFT JOIN marketplace_categories mc ON mc.id=p.marketplace_category_id
       LEFT JOIN vault_core_varian_wajib v ON v.variant_id=p.variant_id
       LEFT JOIN product_rights_reviews rr ON rr.id=p.current_rights_review_id AND rr.product_id=p.id
       WHERE p.id=ANY($1::bigint[]) AND p.status='ACTIVE'
         AND ${testMode ? 'p.is_test=TRUE' : 'COALESCE(p.is_test,FALSE)=FALSE'}
       ORDER BY p.id FOR UPDATE OF p`,
      [ids]
    );
    if (products.length !== cartItems.length) {
      throw Object.assign(new Error('Satu atau beberapa produk tidak tersedia.'),{status:404});
    }
    const productById = new Map(products.map((product)=>[Number(product.id),product]));
    const reservedLines = [];
    let totalXtr = 0;
    let totalCostXtr = 0;

    for (const item of cartItems) {
      const product = productById.get(item.productId);
      if (!isEligibleCheckoutProduct(product,{testMode,ownerAuthorized:testMode})) {
        throw Object.assign(new Error('Produk tidak tersedia.'),{status:404});
      }
      const customerFields=Array.isArray(product.customer_input_fields)?product.customer_input_fields:[];
      const submittedInput=item.customerInput||{};
      const allowedLabels=new Set(customerFields.map((field)=>String(field?.label||'').trim()));
      if(Object.keys(submittedInput).some((label)=>!allowedLabels.has(label)))throw Object.assign(new Error('Data pelanggan tidak sesuai dengan field produk.'),{status:400});
      const customerInputSnapshot={};
      for(const field of customerFields){
        const label=String(field?.label||'').trim(),value=String(submittedInput[label]??'').trim();
        if(field.required===true&&!value)throw Object.assign(new Error('Lengkapi data: '+label+'.'),{status:400});
        if(value.length>Math.min(240,Number(field.maxLength||240)))throw Object.assign(new Error('Data '+label+' terlalu panjang.'),{status:400});
        if(value)customerInputSnapshot[label]=value;
      }
      const sensitiveLabel=/(login|password|sandi|otp|session|recovery|backup|token|credential|email|username|cookie)/i;
      if(Object.keys(customerInputSnapshot).some((label)=>sensitiveLabel.test(label)))throw Object.assign(new Error('Field kredensial autentikasi tidak diperbolehkan.'),{status:400});
      const stockParams = testMode
        ? [item.productId,item.quantity]
        : [item.productId,item.quantity,String(product.current_rights_review_id ?? '')];
      const {rows:stockRows}=await client.query(
        `SELECT i.id FROM inventory_items i
         WHERE i.product_id=$1 AND i.status='AVAILABLE'
           AND i.reserved_order_id IS NULL AND i.reserved_until IS NULL
           AND ${testMode ? 'TRUE' : "NULLIF(BTRIM(i.source_reference),'') IS NOT NULL AND i.rights_review_id=$3"}

         ORDER BY i.id LIMIT $2 FOR UPDATE SKIP LOCKED`,
        stockParams
      );
      if(stockRows.length<item.quantity) {
        throw Object.assign(new Error('Stok tidak mencukupi untuk '+product.name+'.'),{status:409});
      }
      totalXtr += Number(product.sale_price_xtr)*item.quantity;
      if (paymentMode === 'DIPAYUK_QRIS' || paymentMode === 'WALLET_BALANCE') {
        if (!Number.isSafeInteger(Number(product.sale_price_idr)) || Number(product.sale_price_idr) < 1) {
          throw Object.assign(new Error('Harga resmi IDR produk belum tersedia.'),{status:409});
        }
        totalIdr += Number(product.sale_price_idr)*item.quantity;
      }
      totalCostXtr += Number(product.cost_price_xtr)*item.quantity;
      reservedLines.push({item,product,stockRows,customerInputSnapshot});
    }

    if (!Number.isSafeInteger(totalXtr) || totalXtr<=0 || totalXtr>2147483647
        || (['DIPAYUK_QRIS','WALLET_BALANCE'].includes(paymentMode) && (!Number.isSafeInteger(totalIdr) || totalIdr<=0 || totalIdr>9007199254740991))
        || !Number.isSafeInteger(totalCostXtr) || totalCostXtr<0) {
      throw Object.assign(new Error('Total pesanan berada di luar batas transaksi.'),{status:400});
    }
    let walletBalanceIdr=null;
    if(paymentMode==='WALLET_BALANCE'){
      const {rows:customerRows}=await client.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE',[String(req.customer.id)]);
      if(!customerRows[0]) throw Object.assign(new Error('Akun pelanggan tidak ditemukan.'),{status:401});
      walletBalanceIdr=await getWalletBalance(client,req.customer.id);
      if(walletBalanceIdr<totalIdr){
        const format=value=>'Rp'+Number(value).toLocaleString('id-ID');
        throw Object.assign(new Error('Saldo tidak cukup. Saldo tersedia '+format(walletBalanceIdr)+', sedangkan total pesanan '+format(totalIdr)+'. Lakukan top up terlebih dahulu.'),{status:409});
      }
    }
    const walletPaid=paymentMode==='WALLET_BALANCE';
    const orderNumber=`VC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const {rows:orderRows}=await client.query(
      `INSERT INTO orders (order_number,customer_id,status,total_xtr,total_cost_xtr,total_idr,payment_provider,paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $3='PAID' THEN NOW() ELSE NULL END) RETURNING *`,
      [orderNumber,req.customer.id,walletPaid?'PAID':'PENDING_PAYMENT',totalXtr,totalCostXtr,
       ['DIPAYUK_QRIS','WALLET_BALANCE'].includes(paymentMode)?totalIdr:null,paymentMode]
    );
    order=orderRows[0];

    for(const line of reservedLines) {
      const {item,product,stockRows,customerInputSnapshot}=line;
      const itemAvailability = product.availability_mode === 'INDENT' ? 'INDENT' : 'READY';
      const indentDays = itemAvailability === 'INDENT' ? Number(product.indent_deadline_days) : null;
      await client.query(
        `INSERT INTO order_items
          (order_id,product_id,quantity,unit_sale_xtr,unit_cost_xtr,product_name_snapshot,
           availability_mode_snapshot,indent_deadline_days_snapshot,customer_input_snapshot,is_account_snapshot,unit_sale_idr,fulfillment_deadline_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,NULL)`,
        [order.id,product.id,item.quantity,product.sale_price_xtr,product.cost_price_xtr,product.name,
         itemAvailability,indentDays,JSON.stringify(customerInputSnapshot),product.variant_category === 'Akun',
         ['DIPAYUK_QRIS','WALLET_BALANCE'].includes(paymentMode) ? Number(product.sale_price_idr) : null]
      );
      for(const stock of stockRows) {
        const reservation=await client.query(
          `UPDATE inventory_items
           SET status='RESERVED',reserved_order_id=$2,reserved_until=NOW()+${paymentMode === 'DIPAYUK_QRIS' ? "INTERVAL '10 minutes'" : "INTERVAL '15 minutes'"}
           WHERE id=$1 AND status='AVAILABLE' AND reserved_order_id IS NULL
           RETURNING id`,
          [stock.id,order.id]
        );
        if(!reservation.rowCount) throw new Error('INVENTORY_RESERVATION_CONFLICT');
        await client.query(
          `INSERT INTO deliveries (order_id,inventory_item_id,idempotency_key)
           VALUES ($1,$2,$3)`,
          [order.id,stock.id,`${orderNumber}:${stock.id}`]
        );
      }
    }
    if(walletPaid){
      await client.query(
        `INSERT INTO wallet_ledger(customer_id,entry_type,amount_idr,order_id,idempotency_key)
         VALUES($1,'PURCHASE_DEBIT',$2,$3,$4)`,
        [String(req.customer.id),totalIdr,String(order.id),'ORDER:'+String(order.id)+':PURCHASE']
      );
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
    }
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');
    return res.status(error.status??500).json({
      error:error.status?'ORDER_REJECTED':'ORDER_CREATE_FAILED',
      message:error.status?error.message:'Pesanan tidak dapat dibuat saat ini.'
    });
  } finally { client.release(); }

  try {
    if (paymentMode === 'DIPAYUK_QRIS') {
      const callbackUrl = process.env.DIPAYUK_CALLBACK_URL
        || 'https://api.vaultcore.biz.id/api/payments/dipayuk/webhook';
      const payment = await createDipayukInvoice({
        amount:totalIdr,
        ref:order.order_number,
        note:'Pembelian VAULT CORE ' + order.order_number,
        callbackUrl
      });
      await pool.query(
        `UPDATE orders
         SET payment_reference=$2,payment_qr_image=$3,payment_expires_at=$4
         WHERE id=$1 AND status='PENDING_PAYMENT'`,
        [order.id,payment.id,payment.qrImage,payment.expiresAt]
      );
      await pool.query(
        `INSERT INTO transactions
          (order_id,provider,currency,amount_idr,provider_payment_charge_id,status,raw_update)
         VALUES ($1,'DIPAYUK_QRIS','IDR',$2,$3,'PENDING',$4::jsonb)`,
        [order.id,totalIdr,payment.id,JSON.stringify(payment.raw)]
      );
      return res.status(201).json({
        orderNumber:order.order_number,
        paymentMethod:'QRIS',
        currency:'IDR',
        totalIdr,
        paymentReference:payment.id,
        qrisImage:payment.qrImage,
        expiresAt:payment.expiresAt
      });
    }
    if(paymentMode==='WALLET_BALANCE'){
      let delivery={skipped:true};
      try { delivery=await deliverPaidOrder(order.order_number); }
      catch(error) { console.error('[wallet-paid-delivery]',order.order_number,String(error.message||'DELIVERY_FAILED').slice(0,180)); }
      let balanceIdr=null;
      try { balanceIdr=await getWalletBalance(pool,req.customer.id); }
      catch(error) { console.error('[wallet-balance-refresh]',String(error.message||'WALLET_UNAVAILABLE').slice(0,160)); }
      return res.status(201).json({
        orderNumber:order.order_number,status:'PAID',paymentMethod:'WALLET_BALANCE',
        totalIdr,balanceIdr,delivery
      });
    }
    const invoiceUrl=await sendStarsInvoice({
      orderNumber:order.order_number,
      title:`VAULT CORE ${order.order_number}`,
      description:'Pembayaran pesanan produk digital VAULT CORE.',
      amount:Number(order.total_xtr)
    });
    return res.status(201).json({orderNumber:order.order_number,totalXtr:Number(order.total_xtr),invoiceUrl});
  } catch (error) {
    const providerCode = String(error?.code || error?.name || 'INVOICE_CREATE_FAILED').slice(0,100);
    const safeProviderMessage = String(error?.providerMessage || error?.message || 'Unknown provider error')
      .replace(/([?&]apikey=)[^&\\s]+/gi, '$1[redacted]')
      .replace(/(api[-_ ]?key\\s*[:=]\\s*)[^\\s,;]+/gi, '$1[redacted]')
      .replace(/[\\r\\n\\t]+/g, ' ')
      .slice(0,180);
    const safeProviderStatus = String(error?.providerStatus || '')
      .replace(/(api[-_ ]?key\\s*[:=]\\s*)[^\\s,;]+/gi, '$1[redacted]')
      .replace(/[\\r\\n\\t]+/g, ' ')
      .slice(0,80);
    const deliveryFailureDetail = paymentMode === 'DIPAYUK_QRIS'
      ? ['Invoice creation failed', 'code=' + providerCode,
         Number.isInteger(error?.httpStatus) ? 'http=' + error.httpStatus : '',
         safeProviderStatus ? 'provider=' + safeProviderStatus : '',
         'detail=' + safeProviderMessage].filter(Boolean).join('; ').slice(0,420)
      : 'Invoice creation failed; reservation released.';
    if (paymentMode === 'DIPAYUK_QRIS') {
      const diagnostic = {
        orderNumber: order?.order_number || 'UNKNOWN',
        code: providerCode,
        httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null,
        providerStatus: safeProviderStatus || null,
        message: safeProviderMessage
      };
      console.error('[website-qris-invoice-create]', JSON.stringify(diagnostic));
    } else {
      console.error('[telegram-stars-invoice-create]', providerCode, String(error?.message || '').slice(0,200));
    }
    const cleanup=await pool.connect();
    try {
      await cleanup.query('BEGIN');
      await cleanup.query(`UPDATE orders SET status='FAILED' WHERE id=$1 AND status='PENDING_PAYMENT'`,[order.id]);
      await cleanup.query(
        `UPDATE deliveries SET status='REVOKED',last_error=$2
         WHERE order_id=$1 AND status IN ('PENDING','READY','FAILED','REVIEW_REQUIRED')`,
        [order.id,deliveryFailureDetail]
      );
      await cleanup.query(
        `UPDATE inventory_items SET status='AVAILABLE',reserved_order_id=NULL,reserved_until=NULL
         WHERE status='RESERVED' AND reserved_order_id=$1`,
        [order.id]
      );
      await cleanup.query('COMMIT');
    } catch (cleanupError) {
      console.error('[invoice-failure-cleanup]', order?.order_number || 'UNKNOWN', String(cleanupError?.message || 'cleanup failed').slice(0,200));
      await cleanup.query('ROLLBACK');
    }
    finally { cleanup.release(); }
    const paymentLabel = paymentMode === 'DIPAYUK_QRIS' ? 'QRIS' : 'Telegram Stars';
    const suffix = paymentMode === 'DIPAYUK_QRIS' ? ' Kode: ' + providerCode + '.' : '';
    res.status(502).json({error:'INVOICE_CREATE_FAILED',code:providerCode,message:'Tagihan ' + paymentLabel + ' tidak dapat dibuat.' + suffix + ' Silakan coba kembali.'});
  }
}

export async function getMyOrders(req, res) {
  await releaseExpiredPendingOrders();
  const { rows } = await pool.query(
    `SELECT o.order_number, o.status, o.total_xtr, o.total_idr, o.payment_provider, o.created_at, o.paid_at, o.fulfilled_at,
            COALESCE(json_agg(json_build_object(
              'orderItemId',oi.id,'name',oi.product_name_snapshot,'quantity',oi.quantity,
              'category',v.kategori_produk,
              'customerInputs',oi.customer_input_snapshot,
              'availabilityMode',oi.availability_mode_snapshot,
              'indentDeadlineDays',oi.indent_deadline_days_snapshot,
              'fulfillmentDeadlineAt',oi.fulfillment_deadline_at
            )) FILTER (WHERE oi.id IS NOT NULL), '[]') AS items
     FROM orders o
     LEFT JOIN order_items oi ON oi.order_id=o.id
     LEFT JOIN products p ON p.id=oi.product_id
     LEFT JOIN vault_core_varian_wajib v ON v.variant_id=p.variant_id
     WHERE o.customer_id=$1 GROUP BY o.id ORDER BY o.created_at DESC LIMIT 50`,
    [req.customer.id]
  );
  res.json({ orders: rows });
}
