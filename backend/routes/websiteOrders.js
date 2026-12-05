import { Router } from 'express';
import { createOrder, getMyOrders } from '../controllers/orderController.js';
import { getPendingWebsiteDipayukOrder, getWebsiteDipayukStatus } from '../controllers/websitePaymentController.js';
const router=Router();
router.get('/orders/mine',getMyOrders);
router.post('/orders',(req,res)=>createOrder(req,res,{paymentMode:'DIPAYUK_QRIS'}));
router.get('/orders/pending',getPendingWebsiteDipayukOrder);
router.get('/orders/:orderNumber/payment',getWebsiteDipayukStatus);
export default router;
