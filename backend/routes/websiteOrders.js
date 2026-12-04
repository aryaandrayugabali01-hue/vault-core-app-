import { Router } from 'express';
import { createOrder } from '../controllers/orderController.js';
import { getPendingWebsiteDipayukOrder, getWebsiteDipayukStatus } from '../controllers/websitePaymentController.js';

const router=Router();
// Website QRIS checkout accepts a password account or a Telegram-linked customer account.
router.post('/orders',(req,res)=>createOrder(req,res,{paymentMode:'DIPAYUK_QRIS'}));
router.get('/orders/pending',getPendingWebsiteDipayukOrder);
router.get('/orders/:orderNumber/payment',getWebsiteDipayukStatus);
export default router;
