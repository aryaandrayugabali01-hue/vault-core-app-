import { Router } from 'express';
import { createOrder, getMyOrders } from '../controllers/orderController.js';
import { getPendingWebsiteDipayukOrder, getWebsiteDipayukStatus } from '../controllers/websitePaymentController.js';
import { checkoutRateLimit } from '../middleware/rateLimit.js';
import { getWebsiteWallet, createWebsiteWalletTopup, getWebsiteWalletTopupStatus } from '../controllers/walletController.js';
const router=Router();
router.get('/orders/mine',getMyOrders);
router.post('/orders',checkoutRateLimit,(req,res)=>{
  const method=String(req.body?.paymentMethod||'QRIS').toUpperCase();
  const paymentMode=method==='WALLET_BALANCE'?'WALLET_BALANCE':method==='QRIS'?'DIPAYUK_QRIS':null;
  if(!paymentMode) return res.status(400).json({error:'INVALID_PAYMENT_CHANNEL',message:'Pilih QRIS atau Saldo VAULT CORE.'});
  return createOrder(req,res,{paymentMode});
});
router.get('/wallet',getWebsiteWallet);
router.post('/wallet/topups',checkoutRateLimit,createWebsiteWalletTopup);
router.get('/wallet/topups/:reference',getWebsiteWalletTopupStatus);
router.get('/orders/pending',getPendingWebsiteDipayukOrder);
router.get('/orders/:orderNumber/payment',getWebsiteDipayukStatus);
export default router;
